package com.adelson70.echo

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import java.lang.ref.WeakReference

/**
 * Aviso de chamada recebida, chamado pelo núcleo Rust (call_alert.rs) via JNI: funciona com o app em
 * segundo plano ou a tela desligada, sem depender da WebView.
 */
object CallNotifier {
  const val ACT_ANSWER = 1
  const val ACT_REJECT = 2
  const val EXTRA_ACTION = "echo_action"
  const val EXTRA_CALL = "echo_call"

  private const val CH_CALL = "echo_call"
  private const val CH_SERVICE = "echo_service"
  private const val ID_CALL = 1
  const val ID_SERVICE = 2

  /** Botões da notificação -> núcleo Rust (call_alert.rs). */
  @JvmStatic external fun nativeAction(action: Int)

  /** App na tela: o aviso da própria interface basta. */
  @Volatile var visible = false
  /** Chamada tocando agora (nome, número), para reexibir o aviso se o app sair da tela. */
  @Volatile private var ringing: Pair<String, String>? = null

  /** Há chamada (tocando ou em curso): só então o app pode aparecer sobre a tela bloqueada. */
  @Volatile var inCall = false
    private set
  /** Atividade na tela, para tirá-la de cima da tela bloqueada quando a chamada acaba. */
  @Volatile var activity: WeakReference<MainActivity>? = null

  @JvmStatic
  fun onCallState(context: Context, ringing: Boolean, name: String, number: String) {
    this.ringing = if (ringing) name to number else null
    if (ringing) inCall = true
    refresh(context)
  }

  /** Núcleo sem chamada (atendida e encerrada, ou perdida). */
  @JvmStatic
  fun onIdle() {
    inCall = false
    val a = activity?.get() ?: return
    a.runOnUiThread { a.showOverLockScreen(false) }
  }

  fun refresh(context: Context) {
    channels(context)
    val nm = NotificationManagerCompat.from(context)
    val call = ringing
    if (call == null || visible) {
      nm.cancel(ID_CALL)
      return
    }
    if (!nm.areNotificationsEnabled()) return
    val (name, number) = call

    val open = Intent(context, MainActivity::class.java)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      .putExtra(EXTRA_CALL, true)
    val answer = Intent(open).putExtra(EXTRA_ACTION, ACT_ANSWER)
    val reject = Intent(context, ActionReceiver::class.java).putExtra(EXTRA_ACTION, ACT_REJECT)
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    val piOpen = PendingIntent.getActivity(context, 10, open, flags)
    val piAnswer = PendingIntent.getActivity(context, 11, answer, flags)
    val piReject = PendingIntent.getBroadcast(context, 12, reject, flags)

    val n = NotificationCompat.Builder(context, CH_CALL)
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentTitle(name.ifEmpty { "Chamada recebida" })
      .setContentText(if (name == number || number.isEmpty()) "Chamada recebida" else "Chamada recebida de $number")
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setAutoCancel(false)
      .setContentIntent(piOpen)
      // Tela cheia com o aparelho bloqueado/tela desligada; com ele em uso, vira aviso flutuante.
      .setFullScreenIntent(piOpen, true)
      .addAction(0, "Recusar", piReject)
      .addAction(0, "Atender", piAnswer)
      .build()
    try {
      nm.notify(ID_CALL, n)
    } catch (_: SecurityException) {
      // sem permissão de notificação: o toque continua, só não há aviso
    }
  }

  fun channels(context: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    val nm = context.getSystemService(NotificationManager::class.java)
    // O toque sai do app (mesmo som da tela de chamada): o canal fica sem som para não tocar dobrado.
    nm.createNotificationChannel(NotificationChannel(CH_CALL, "Chamadas recebidas", NotificationManager.IMPORTANCE_HIGH).apply {
      setSound(null, null)
      enableVibration(false)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    })
    nm.createNotificationChannel(NotificationChannel(CH_SERVICE, "Echo em segundo plano", NotificationManager.IMPORTANCE_MIN).apply {
      setShowBadge(false)
    })
  }

  fun serviceNotification(context: Context): Notification {
    channels(context)
    val open = PendingIntent.getActivity(
      context, 20,
      Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    return NotificationCompat.Builder(context, CH_SERVICE)
      .setSmallIcon(R.mipmap.ic_launcher)
      .setContentTitle("Echo")
      .setContentText("Pronto para receber chamadas")
      .setPriority(NotificationCompat.PRIORITY_MIN)
      .setOngoing(true)
      .setContentIntent(open)
      .build()
  }
}

/** Recusar sem abrir o app. */
class ActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val action = intent.getIntExtra(CallNotifier.EXTRA_ACTION, 0)
    if (action == 0) return
    try {
      CallNotifier.nativeAction(action)
    } catch (_: UnsatisfiedLinkError) {
      // processo recriado sem o núcleo carregado: não há chamada para recusar
    }
  }
}

/**
 * Serviço em primeiro plano: mantém o processo (e o registro SIP) vivo com o app fora da tela.
 * Iniciado pela MainActivity; encerra junto com a tarefa do app.
 */
class EchoService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val type = if (Build.VERSION.SDK_INT >= 30) ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL else 0
    try {
      ServiceCompat.startForeground(this, CallNotifier.ID_SERVICE, CallNotifier.serviceNotification(this), type)
    } catch (e: Exception) {
      android.util.Log.w("Echo", "serviço em primeiro plano recusado: $e")
      stopSelf()
    }
    return START_STICKY
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    // Removido dos recentes: encerra de vez (o núcleo morre com o processo).
    stopSelf()
    super.onTaskRemoved(rootIntent)
  }

  companion object {
    fun start(context: Context) {
      try {
        ContextCompat.startForegroundService(context, Intent(context, EchoService::class.java))
      } catch (e: Exception) {
        android.util.Log.w("Echo", "não iniciou o serviço: $e")
      }
    }
  }
}
