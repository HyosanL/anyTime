package app.rokafa.anytime

import android.content.ContentResolver
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Rect
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer

@Suppress("DEPRECATION")
internal fun boardOrigin(context: Context): String? {
    val data = context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA).metaData
    return pinnedBoardOrigin(data?.getString("memberFileOrigin").orEmpty())
}

internal fun sampledBoardImage(bytes: ByteArray, bound: Int, mime: String? = null): Bitmap {
    val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
    require(opts.outMimeType in setOf("image/jpeg", "image/png", "image/webp"))
    require(mime == null || opts.outMimeType == mime)
    require(opts.outWidth in 1..12000 && opts.outHeight in 1..12000)
    opts.inJustDecodeBounds = false
    opts.inSampleSize = 1
    while (maxOf(opts.outWidth, opts.outHeight) > bound * opts.inSampleSize) opts.inSampleSize *= 2
    return requireNotNull(BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts))
}

private fun decodePhoto(bytes: ByteArray): Bitmap {
    if (Build.VERSION.SDK_INT >= 28) {
        return ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(bytes))) { decoder, info, _ ->
            require(!info.isAnimated && info.size.width in 1..12000 && info.size.height in 1..12000)
            val scale = maxOf(info.size.width, info.size.height, 1080)
            decoder.setTargetSize(maxOf(1, info.size.width * 1080 / scale), maxOf(1, info.size.height * 1080 / scale))
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        }
    }
    val source = sampledBoardImage(bytes, 1600)
    if (bytes.first() != (-1).toByte()) return source
    val orientation = ExifInterface(bytes.inputStream()).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1)
    val transform = Matrix().apply {
        when (orientation) {
            2 -> setScale(-1f, 1f)
            3 -> setRotate(180f)
            4 -> setScale(1f, -1f)
            5 -> { setRotate(90f); postScale(-1f, 1f) }
            6 -> setRotate(90f)
            7 -> { setRotate(270f); postScale(-1f, 1f) }
            8 -> setRotate(270f)
            else -> return source
        }
    }
    return Bitmap.createBitmap(source, 0, 0, source.width, source.height, transform, true)
        .also { if (it !== source) source.recycle() }
}

// Draw only pixels onto an opaque sRGB surface. No source file, name, EXIF or URI leaves the device.
private fun Bitmap.jpeg(edge: Int, quality: Int, limit: Int): ByteArray {
    val scale = maxOf(width, height, edge)
    val w = maxOf(1, width * edge / scale)
    val h = maxOf(1, height * edge / scale)
    val output = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    try {
        Canvas(output).apply {
            drawColor(Color.WHITE)
            drawBitmap(this@jpeg, null, Rect(0, 0, w, h), Paint(Paint.FILTER_BITMAP_FLAG))
        }
        val data = ByteArrayOutputStream()
        check(output.compress(Bitmap.CompressFormat.JPEG, quality, data))
        require(data.size() in 1..limit)
        return data.toByteArray()
    } finally {
        output.recycle()
    }
}

internal fun preparePhoto(resolver: ContentResolver, uri: Uri): BoardPhoto {
    require(uri.scheme == ContentResolver.SCHEME_CONTENT)
    val bitmap = decodePhoto(requireNotNull(resolver.openInputStream(uri)).use { it.boundedBytes(12 * 1024 * 1024) })
    try {
        return BoardPhoto(bitmap.jpeg(1080, 85, imageLimit), bitmap.jpeg(360, 55, thumbLimit))
    } finally {
        bitmap.recycle()
    }
}
