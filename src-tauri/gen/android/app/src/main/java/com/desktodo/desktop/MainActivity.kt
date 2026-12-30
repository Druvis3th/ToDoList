package com.desktodo.desktop

import android.annotation.SuppressLint
import android.os.Bundle
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge

class MainActivity : TauriActivity() {
  private var boundWebView: WebView? = null

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }

  @SuppressLint("JavascriptInterface")
  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    boundWebView = webView
    webView.addJavascriptInterface(AndroidReminderBridge(this, webView), "DeskTodoAndroid")
  }

  override fun onResume() {
    super.onResume()
    AndroidReminderBridge.notifyWebViewResume()
  }

  override fun onDestroy() {
    AndroidReminderBridge.detachWebView(boundWebView)
    boundWebView = null
    super.onDestroy()
  }
}
