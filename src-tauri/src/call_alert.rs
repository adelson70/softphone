//! Aviso nativo de chamada recebida, disparado pelo núcleo (não pela WebView): aparece com a janela
//! minimizada, atrás de outras ou com o app em segundo plano.
//! - Linux: notificação do sistema (D-Bus) com Atender/Recusar; a janela também é trazida para frente.
//! - Android: notificação de chamada em tela cheia + serviço em primeiro plano (`CallNotifier.kt`).
use crate::sip::engine::{self, CallStatus, Snapshot};
use std::sync::Mutex;
use tauri::AppHandle;

static RINGING: Mutex<bool> = Mutex::new(false);

/// Ações vindas do aviso (mesmos números no Kotlin).
pub const ACT_ANSWER: i32 = 1;
pub const ACT_REJECT: i32 = 2;

/// Chamado a cada snapshot; só age quando começa ou termina uma chamada recebida.
pub fn on_snapshot(app: &AppHandle, s: &Snapshot) {
    let ringing = s.call_status == CallStatus::Incoming;
    {
        let mut was = RINGING.lock().unwrap();
        if *was == ringing {
            return;
        }
        *was = ringing;
    }
    let (name, number) = match &s.incoming {
        Some(i) => {
            let number = if i.user.is_empty() { i.uri.clone() } else { i.user.clone() };
            let name = if i.display_name.is_empty() { number.clone() } else { i.display_name.clone() };
            (name, number)
        }
        None => (String::new(), String::new()),
    };
    platform::set(app, ringing, name, number);
}

/// Executa a ação fora da thread de eventos (que é a do PJSIP: `exec_blocking` ali travaria).
pub fn act(action: i32) {
    std::thread::spawn(move || {
        let r = engine::engine().exec_blocking(move |e| match action {
            ACT_ANSWER => e.answer(),
            ACT_REJECT => e.reject(),
            _ => Ok(()),
        });
        if let Some(Err(m)) = r {
            eprintln!("[aviso] ação {action}: {m}");
        }
    });
}

#[cfg(desktop)]
fn raise(app: &AppHandle) {
    use tauri::Manager;
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.request_user_attention(Some(tauri::UserAttentionType::Critical));
        let _ = w.set_focus();
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use super::*;
    use futures_lite::future::block_on;
    use notify_rust::{Hint, Notification, NotificationHandle, NotificationResponse, Timeout, Urgency};
    use std::sync::Arc;

    /// Notificação aberta. O GNOME só aceita fechá-la pela mesma conexão D-Bus que a criou,
    /// por isso o handle é compartilhado entre a espera pelos botões e o fechamento.
    static OPEN: Mutex<Option<Arc<NotificationHandle>>> = Mutex::new(None);

    pub fn set(app: &AppHandle, ringing: bool, name: String, number: String) {
        if !ringing {
            close();
            return;
        }
        raise(app);
        let app = app.clone();
        std::thread::spawn(move || {
            let body = if name == number { "Chamada recebida".to_string() } else { format!("Chamada recebida de {number}") };
            let shown = Notification::new()
                .appname("Echo")
                .summary(&name)
                .body(&body)
                .icon("call-start")
                .action("default", "Abrir")
                .action("answer", "Atender")
                .action("reject", "Recusar")
                .urgency(Urgency::Critical)
                .hint(Hint::Category("call.incoming".into()))
                .hint(Hint::Resident(true))
                .timeout(Timeout::Never)
                .show();
            let handle = match shown {
                Ok(h) => Arc::new(h),
                Err(e) => return eprintln!("[aviso] notificação: {e}"),
            };
            *OPEN.lock().unwrap() = Some(handle.clone());
            // A chamada pode ter acabado enquanto a notificação era criada.
            if !*RINGING.lock().unwrap() {
                close();
            }
            block_on(handle.wait_for_action_async(|r: &NotificationResponse| match r {
                NotificationResponse::Action(a) if a == "answer" => {
                    act(ACT_ANSWER);
                    raise(&app);
                }
                NotificationResponse::Action(a) if a == "reject" => act(ACT_REJECT),
                NotificationResponse::Default => raise(&app),
                _ => {}
            }));
            let mut open = OPEN.lock().unwrap();
            if open.as_ref().is_some_and(|h| Arc::ptr_eq(h, &handle)) {
                *open = None;
            }
        });
    }

    fn close() {
        let handle = OPEN.lock().unwrap().take();
        if let Some(h) = handle {
            block_on(h.close_async());
        }
    }
}

#[cfg(all(desktop, not(target_os = "linux")))]
mod platform {
    use super::*;
    pub fn set(app: &AppHandle, ringing: bool, _name: String, _number: String) {
        if ringing {
            raise(app);
        }
    }
}

#[cfg(target_os = "android")]
mod platform {
    use super::*;
    use jni::objects::{JObject, JValue};
    use jni::sys::jint;
    use jni::{JNIEnv, JavaVM};

    pub fn set(_app: &AppHandle, ringing: bool, name: String, number: String) {
        // Fora da thread do PJSIP: o Kotlin pode demorar (notificação, serviço).
        std::thread::spawn(move || {
            if let Err(e) = call(ringing, &name, &number) {
                eprintln!("[aviso] JNI: {e}");
            }
        });
    }

    /// `CallNotifier.onCallState(Context, Boolean, String, String)`. A classe do app é carregada pelo
    /// ClassLoader do contexto: `FindClass` numa thread nativa só enxerga as classes do sistema.
    fn call(ringing: bool, name: &str, number: &str) -> jni::errors::Result<()> {
        let ctx = ndk_context::android_context();
        let vm = unsafe { JavaVM::from_raw(ctx.vm().cast()) }?;
        let mut env = vm.attach_current_thread()?;
        let context = unsafe { JObject::from_raw(ctx.context().cast()) };
        let loader = env.call_method(&context, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])?.l()?;
        let cname = env.new_string("com.adelson70.echo.CallNotifier")?;
        let class = env
            .call_method(&loader, "loadClass", "(Ljava/lang/String;)Ljava/lang/Class;", &[JValue::Object(&cname)])?
            .l()?;
        let name = env.new_string(name)?;
        let number = env.new_string(number)?;
        let r = env.call_static_method(
            jni::objects::JClass::from(class),
            "onCallState",
            "(Landroid/content/Context;ZLjava/lang/String;Ljava/lang/String;)V",
            &[JValue::Object(&context), JValue::Bool(ringing.into()), JValue::Object(&name), JValue::Object(&number)],
        );
        if env.exception_check()? {
            env.exception_describe()?;
            env.exception_clear()?;
        }
        r.map(|_| ())
    }

    /// Botões da notificação (Kotlin: `CallNotifier.nativeAction`).
    #[no_mangle]
    pub extern "system" fn Java_com_adelson70_echo_CallNotifier_nativeAction(_env: JNIEnv, _class: JObject, action: jint) {
        act(action);
    }
}

#[cfg(target_os = "ios")]
mod platform {
    use super::*;
    pub fn set(_app: &AppHandle, _ringing: bool, _name: String, _number: String) {}
}
