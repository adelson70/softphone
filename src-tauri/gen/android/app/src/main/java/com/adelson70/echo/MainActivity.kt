package com.adelson70.echo

import android.Manifest
import android.content.pm.PackageManager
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
    // O PJSIP captura áudio via OpenSL ES: precisa da permissão em tempo de execução.
    if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
      ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.RECORD_AUDIO), REQ_MIC)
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
    private const val REQ_MIC = 1001
  }
}
