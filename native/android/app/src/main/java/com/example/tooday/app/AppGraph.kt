package com.example.tooday.app

import android.content.Context
import android.webkit.CookieManager
import android.webkit.WebStorage
import com.example.tooday.BuildConfig
import com.example.tooday.account.AccountApi
import com.example.tooday.account.AccountSession
import com.example.tooday.account.KeystoreCipher
import com.example.tooday.account.SessionRenewal
import com.example.tooday.account.TokenVault
import com.example.tooday.account.UrlConnectionHttpClient
import com.example.tooday.account.WebSessionOpener
import com.example.tooday.account.WebTicketResult
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

class AppGraph private constructor(context: Context, bffOrigin: String) {
    val worker: ExecutorService = Executors.newSingleThreadExecutor()
    val ender: ExecutorService = Executors.newSingleThreadExecutor()
    val cookieWriter: ExecutorService = Executors.newSingleThreadExecutor()
    val versionChecker: ExecutorService = Executors.newSingleThreadExecutor()
    private val api = AccountApi(bffOrigin, UrlConnectionHttpClient())
    val session = AccountSession(api, TokenVault(KeystoreCipher(), accountDirectory(context)))
    private val opener = WebSessionOpener(context, bffOrigin, writeCookies = ::writeCookies)

    fun writeCookies() {
        cookieWriter.execute { CookieManager.getInstance().flush() }
    }

    val account = object : AppAccount {
        override fun isSignedIn() = session.isSignedIn

        override fun webTicket(): WebTicketResult = session.webTicket()

        override fun openWebSession(ticket: String, done: (Boolean) -> Unit) = opener.open(ticket, done)

        override fun signOut() = session.signOut()

        override fun renewIfExpiring(): SessionRenewal? = session.renewIfExpiring(System.currentTimeMillis())

        override fun isTooOld(): Boolean = AppVersion.isTooOld(BuildConfig.VERSION_NAME, api.minimumAndroidVersion())

        override fun changePassword(current: String, new: String) = session.changePassword(current, new)

        override fun deleteAccount(password: String) = session.deleteAccount(password)

        override fun clearWebData(done: () -> Unit) {
            WebStorage.getInstance().deleteAllData()
            CookieManager.getInstance().removeAllCookies {
                writeCookies()
                done()
            }
        }
    }

    companion object {
        @Volatile private var shared: AppGraph? = null

        fun of(context: Context, bffOrigin: String): AppGraph =
            shared ?: synchronized(this) { shared ?: AppGraph(context.applicationContext, bffOrigin).also { shared = it } }

        fun accountDirectory(context: Context): File = File(context.noBackupFilesDir, "account")
    }
}
