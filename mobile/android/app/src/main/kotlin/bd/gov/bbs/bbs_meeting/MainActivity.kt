package bd.gov.bbs.bbs_meeting

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.File
import java.io.IOException
import java.util.concurrent.Executors

/**
 * Native part of lib/downloads/download_service.dart:
 * - saveToDownloads: copy a temp file into the public Downloads folder
 *   (MediaStore on Android 10+, the folder itself with WRITE_EXTERNAL_STORAGE on 7-9).
 * - openUri: open a MediaStore file with another app (ACTION_VIEW).
 */
class MainActivity : FlutterActivity() {
    private val channelName = "bd.gov.bbs.bbs_meeting/downloads"
    private val storageRequestCode = 4711
    private val io = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())

    /** A save waiting for the storage permission answer (Android 7-9). */
    private var pendingSave: ((Boolean) -> Unit)? = null

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, channelName)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "saveToDownloads" -> {
                        val path = call.argument<String>("path")
                        val name = call.argument<String>("name")
                        val mime = call.argument<String>("mime") ?: "application/octet-stream"
                        val source = path?.let { File(it) }
                        // Only temp files of this app are copied.
                        if (source == null || name == null || !isInsideCache(source)) {
                            result.error("ARGS", "Invalid arguments", null)
                        } else {
                            save(source, name, mime, result)
                        }
                    }
                    "openUri" -> {
                        val uri = call.argument<String>("uri")
                        val mime = call.argument<String>("mime") ?: "*/*"
                        result.success(uri != null && openUri(Uri.parse(uri), mime))
                    }
                    else -> result.notImplemented()
                }
            }
    }

    private fun isInsideCache(file: File): Boolean =
        file.canonicalPath.startsWith(cacheDir.canonicalPath + File.separator)

    private fun save(source: File, name: String, mime: String, result: MethodChannel.Result) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            runIo(result) { saveWithMediaStore(source, name, mime) }
            return
        }
        withStoragePermission { granted ->
            if (granted) runIo(result) { saveToPublicFolder(source, name) }
            else result.error("PERMISSION", "Storage permission denied", null)
        }
    }

    private fun runIo(result: MethodChannel.Result, work: () -> Map<String, String?>) {
        io.execute {
            try {
                val value = work()
                main.post { result.success(value) }
            } catch (error: Exception) {
                main.post { result.error("SAVE_FAILED", error.javaClass.simpleName, null) }
            }
        }
    }

    private fun saveWithMediaStore(source: File, name: String, mime: String): Map<String, String?> {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) throw IOException("MediaStore needs Android 10")
        val resolver = contentResolver
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, mime)
            put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            ?: throw IOException("MediaStore insert failed")
        try {
            val out = resolver.openOutputStream(uri) ?: throw IOException("No output stream")
            out.use { stream -> source.inputStream().use { it.copyTo(stream) } }
            values.clear()
            values.put(MediaStore.MediaColumns.IS_PENDING, 0)
            resolver.update(uri, values, null, null)
        } catch (error: Exception) {
            resolver.delete(uri, null, null)
            throw error
        }
        return mapOf("uri" to uri.toString(), "name" to name, "path" to null)
    }

    @Suppress("DEPRECATION") // The public folder API is the only way on Android 7-9.
    private fun saveToPublicFolder(source: File, name: String): Map<String, String?> {
        val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
        if (!dir.exists() && !dir.mkdirs()) throw IOException("No Downloads folder")
        val target = uniqueFile(dir, name)
        source.copyTo(target)
        MediaScannerConnection.scanFile(this, arrayOf(target.absolutePath), null, null)
        return mapOf("uri" to null, "name" to target.name, "path" to target.absolutePath)
    }

    /** "report.pdf" → "report (1).pdf" when the name is taken. */
    private fun uniqueFile(dir: File, name: String): File {
        var file = File(dir, name)
        if (!file.exists()) return file
        val dot = name.lastIndexOf('.')
        val base = if (dot > 0) name.substring(0, dot) else name
        val ext = if (dot > 0) name.substring(dot) else ""
        var n = 1
        while (file.exists()) {
            file = File(dir, "$base ($n)$ext")
            n++
        }
        return file
    }

    private fun openUri(uri: Uri, mime: String): Boolean {
        if (uri.scheme != "content") return false
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, mime)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        return try {
            startActivity(intent)
            true
        } catch (error: ActivityNotFoundException) {
            false
        }
    }

    private fun withStoragePermission(then: (Boolean) -> Unit) {
        val permissions = arrayOf(
            Manifest.permission.WRITE_EXTERNAL_STORAGE,
            Manifest.permission.READ_EXTERNAL_STORAGE,
        )
        if (permissions.all { checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }) {
            then(true)
            return
        }
        pendingSave?.invoke(false)
        pendingSave = then
        requestPermissions(permissions, storageRequestCode)
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray,
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != storageRequestCode) return
        val callback = pendingSave ?: return
        pendingSave = null
        callback(grantResults.isNotEmpty() && grantResults.all { it == PackageManager.PERMISSION_GRANTED })
    }

    override fun onDestroy() {
        io.shutdown()
        super.onDestroy()
    }
}
