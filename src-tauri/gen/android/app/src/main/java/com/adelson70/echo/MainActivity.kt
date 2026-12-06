package com.adelson70.echo

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.graphics.Color
import android.media.AudioManager
import android.os.Bundle
import android.view.View
import android.webkit.WebView
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import java.lang.ref.WeakReference

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)

    // Tema claro: fundo igual ao da UI e ícones escuros nas barras do sistema.
    window.decorView.setBackgroundColor(Color.parseColor("#F5F7FB"))
    WindowCompat.getInsetsController(window, window.decorView).apply {
      isAppearanceLightStatusBars = true
      isAppearanceLightNavigationBars = true
    }

    // A WebView do Android não expõe env(safe-area-inset-*): aplica as barras do sistema
    // (e o teclado) como padding do conteúdo, para nada ficar por baixo da status bar.
    val content = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { v, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
      v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
      WindowInsetsCompat.CONSUMED
    }

    // Botões de volume controlam o áudio de chamada.
    volumeControlStream = AudioManager.STREAM_VOICE_CALL
    // O PJSIP captura áudio via OpenSL ES; o aviso de chamada precisa de notificações (Android 13+).
    val wanted = mutableListOf(Manifest.permission.RECORD_AUDIO)
    if (Build.VERSION.SDK_INT >= 33) wanted += Manifest.permission.POST_NOTIFICATIONS
    val missing = wanted.filter { ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED }
    if (missing.isNotEmpty()) ActivityCompat.requestPermissions(this, missing.toTypedArray(), REQ_PERMS)

    // Segundo plano: serviço em primeiro plano mantém o processo e o registro SIP vivos.
    EchoService.start(this)
    CallNotifier.activity = WeakReference(this)
    askFullScreenIntent()
    askBatteryExemption()
    handleCallIntent(intent)
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    handleCallIntent(intent)
  }

  override fun onResume() {
    super.onResume()
    CallNotifier.visible = true
    CallNotifier.refresh(this)
  }

  override fun onStop() {
    super.onStop()
    CallNotifier.visible = false
    CallNotifier.refresh(this)
    // Só aparece por cima da tela bloqueada enquanto atende uma chamada.
    showOverLockScreen(false)
  }

  /** Aberto pela notificação de chamada: liga a tela, passa da tela de bloqueio e executa o botão tocado. */
  private fun handleCallIntent(intent: Intent?) {
    if (intent?.getBooleanExtra(CallNotifier.EXTRA_CALL, false) != true) return
    // Aviso tocado depois de a chamada acabar: abre normalmente, sem passar da tela de bloqueio.
    if (CallNotifier.inCall) showOverLockScreen(true)
    val action = intent.getIntExtra(CallNotifier.EXTRA_ACTION, 0)
    intent.removeExtra(CallNotifier.EXTRA_ACTION)
    intent.removeExtra(CallNotifier.EXTRA_CALL)
    if (action != 0) CallNotifier.nativeAction(action)
  }

  override fun onDestroy() {
    if (CallNotifier.activity?.get() === this) CallNotifier.activity = null
    super.onDestroy()
  }

  fun showOverLockScreen(on: Boolean) {
    if (Build.VERSION.SDK_INT >= 27) {
      setShowWhenLocked(on)
      setTurnScreenOn(on)
    } else {
      @Suppress("DEPRECATION")
      val f = android.view.WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or android.view.WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
      if (on) window.addFlags(f) else window.clearFlags(f)
    }
  }

  /**
   * Android 14+: a tela cheia de chamada depende de permissão que vem negada para apps fora da Play Store.
   * Sem ela, a chamada com a tela apagada vira só uma notificação. Pede uma vez.
   */
  private fun askFullScreenIntent() {
    if (Build.VERSION.SDK_INT < 34) return
    if (getSystemService(android.app.NotificationManager::class.java).canUseFullScreenIntent()) return
    val prefs = getSharedPreferences("echo", MODE_PRIVATE)
    if (prefs.getBoolean("asked_fsi", false)) return
    prefs.edit().putBoolean("asked_fsi", true).apply()
    try {
      startActivity(Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:$packageName")))
    } catch (_: Exception) {
    }
  }

  /** Sem a isenção de economia de bateria o Android corta a rede em repouso e o registro SIP expira. Pede uma vez. */
  @SuppressLint("BatteryLife")
  private fun askBatteryExemption() {
    if (Build.VERSION.SDK_INT < 23) return
    val pm = getSystemService(PowerManager::class.java)
    if (pm.isIgnoringBatteryOptimizations(packageName)) return
    val prefs = getSharedPreferences("echo", MODE_PRIVATE)
    if (prefs.getBoolean("asked_battery", false)) return
    prefs.edit().putBoolean("asked_battery", true).apply()
    try {
      startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
    } catch (_: Exception) {
    }
  }

  // Voltar: primeiro fecha gavetas da UI (window.__echoBack); senão volta no histórico;
  // na raiz, manda o app para segundo plano sem encerrar (o SIP continua recebendo chamadas).
  override fun onWebViewCreate(webView: WebView) {
    // Toques de chamada (recebendo, chamando, ocupado, espera) tocam sem gesto do usuário.
    webView.settings.mediaPlaybackRequiresUserGesture = false
    onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
      override fun handleOnBackPressed() {
        webView.evaluateJavascript("(window.__echoBack && window.__echoBack()) === true") { handled ->
          if (handled == "true") return@evaluateJavascript
          if (webView.canGoBack()) webView.goBack() else moveTaskToBack(true)
        }
      }
    })
  }

  companion object {
    private const val REQ_PERMS = 1001
  }
}
