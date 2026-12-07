package com.jigglepaint.app;

import android.Manifest;
import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

/**
 * Native export delivery for JigglePaint.
 *
 * The app generates GIF / MP4 / WebM / PNG files in JavaScript. This plugin takes
 * the finished bytes and either:
 *   1. saves them to the device gallery (MediaStore → Pictures/JigglePaint or
 *      Movies/JigglePaint) — the "Save to camera roll" feature, or
 *   2. shares them through the Android share sheet / a specific app such as
 *      Snapchat (FileProvider content URI + ACTION_SEND + MIME type), or
 *   3. copies them to the clipboard for pasting into chat apps.
 */
@CapacitorPlugin(
    name = "ExportSaver",
    permissions = {
        @Permission(alias = "storage", strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE })
    }
)
public class ExportSaverPlugin extends Plugin {

    /** Gallery folders created on the device. */
    private static final String GALLERY_FOLDER = "JigglePaint";

    /** Apps we can offer a one-tap share button for (visibility declared in the manifest). */
    private static final String[] KNOWN_TARGETS = {
        "com.snapchat.android",
        "com.instagram.android",
        "com.whatsapp",
        "org.telegram.messenger",
        "com.google.android.apps.messaging",
        "com.facebook.katana"
    };

    /* ------------------------------------------------------------------ */
    /* Helpers                                                             */
    /* ------------------------------------------------------------------ */

    private static String safeName(String filename, String fallback) {
        if (filename == null || filename.trim().isEmpty()) return fallback;
        return filename.replaceAll("[\\\\/:*?\"<>|]", "_");
    }

    private static String normalizeMime(String mimeType, String filename) {
        if (mimeType != null && mimeType.contains("/")) return mimeType;
        String name = filename == null ? "" : filename.toLowerCase();
        if (name.endsWith(".gif")) return "image/gif";
        if (name.endsWith(".png")) return "image/png";
        if (name.endsWith(".mp4")) return "video/mp4";
        if (name.endsWith(".webm")) return "video/webm";
        return "application/octet-stream";
    }

    private static byte[] decodeData(String data) throws Exception {
        if (data == null || data.isEmpty()) throw new Exception("Missing file data");
        return Base64.decode(data, Base64.DEFAULT);
    }

    private boolean needsLegacyStoragePermission() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.Q;
    }

    /* ------------------------------------------------------------------ */
    /* Save to gallery / camera roll                                       */
    /* ------------------------------------------------------------------ */

    @PluginMethod
    public void saveToGallery(PluginCall call) {
        if (needsLegacyStoragePermission() && getPermissionState("storage") != PermissionState.GRANTED) {
            requestPermissionForAlias("storage", call, "storagePermissionCallback");
            return;
        }
        performSaveToGallery(call);
    }

    @PermissionCallback
    private void storagePermissionCallback(PluginCall call) {
        if (getPermissionState("storage") == PermissionState.GRANTED) {
            performSaveToGallery(call);
        } else {
            call.reject("Storage permission is required to save to the gallery on this Android version");
        }
    }

    private void performSaveToGallery(PluginCall call) {
        String filename = safeName(call.getString("filename"), "jigglepaint.gif");
        String mimeType = normalizeMime(call.getString("mimeType"), filename);
        boolean isVideo = mimeType.startsWith("video/");
        try {
            byte[] bytes = decodeData(call.getString("data"));
            Context context = getContext();
            ContentResolver resolver = context.getContentResolver();

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, filename);
                values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
                values.put(
                    MediaStore.MediaColumns.RELATIVE_PATH,
                    (isVideo ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_PICTURES)
                        + File.separator + GALLERY_FOLDER
                );
                values.put(MediaStore.MediaColumns.IS_PENDING, 1);

                Uri collection = isVideo
                    ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                    : MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
                Uri item = resolver.insert(collection, values);
                if (item == null) throw new Exception("Could not create a gallery entry");

                try (OutputStream out = resolver.openOutputStream(item)) {
                    if (out == null) throw new Exception("Could not open gallery output stream");
                    out.write(bytes);
                    out.flush();
                }
                values.clear();
                values.put(MediaStore.MediaColumns.IS_PENDING, 0);
                resolver.update(item, values, null, null);

                JSObject result = new JSObject();
                result.put("saved", true);
                result.put("uri", item.toString());
                result.put(
                    "location",
                    (isVideo ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_PICTURES)
                        + "/" + GALLERY_FOLDER
                );
                call.resolve(result);
                return;
            }

            // Android 8/9: write to the public folder and let the media scanner index it.
            File directory = new File(
                Environment.getExternalStoragePublicDirectory(
                    isVideo ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_PICTURES
                ),
                GALLERY_FOLDER
            );
            if (!directory.exists() && !directory.mkdirs()) {
                throw new Exception("Could not create the gallery folder");
            }
            File file = new File(directory, filename);
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(bytes);
                out.flush();
            }
            MediaScannerConnection.scanFile(
                context,
                new String[] { file.getAbsolutePath() },
                new String[] { mimeType },
                null
            );

            JSObject result = new JSObject();
            result.put("saved", true);
            result.put("uri", Uri.fromFile(file).toString());
            result.put(
                "location",
                (isVideo ? Environment.DIRECTORY_MOVIES : Environment.DIRECTORY_PICTURES)
                    + "/" + GALLERY_FOLDER
            );
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Could not save to the gallery: " + error.getMessage(), error);
        }
    }

    /* ------------------------------------------------------------------ */
    /* Share (chooser, or a specific app like Snapchat)                    */
    /* ------------------------------------------------------------------ */

    @PluginMethod
    public void share(PluginCall call) {
        String filename = safeName(call.getString("filename"), "jigglepaint.gif");
        String mimeType = normalizeMime(call.getString("mimeType"), filename);
        String packageName = call.getString("packageName");
        try {
            Context context = getContext();
            byte[] bytes = decodeData(call.getString("data"));

            File sharedDir = new File(context.getCacheDir(), "shared");
            if (!sharedDir.exists() && !sharedDir.mkdirs()) {
                throw new Exception("Could not create the share cache folder");
            }
            File file = new File(sharedDir, filename);
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(bytes);
                out.flush();
            }

            Uri uri = FileProvider.getUriForFile(
                context,
                context.getPackageName() + ".fileprovider",
                file
            );

            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType(mimeType);
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.putExtra(Intent.EXTRA_TEXT, "Made with JigglePaint");
            send.setClipData(ClipData.newRawUri(filename, uri));
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

            PackageManager packageManager = context.getPackageManager();
            if (packageName != null) {
                send.setPackage(packageName);
                if (send.resolveActivity(packageManager) == null) {
                    JSObject result = new JSObject();
                    result.put("started", false);
                    result.put("reason", "not_installed_or_unsupported");
                    call.resolve(result);
                    return;
                }
                send.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(send);
            } else {
                Intent chooser = Intent.createChooser(send, "Share your drawing");
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(chooser);
            }

            JSObject result = new JSObject();
            result.put("started", true);
            result.put("uri", uri.toString());
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Could not share the file: " + error.getMessage(), error);
        }
    }

    /* ------------------------------------------------------------------ */
    /* Copy to clipboard (paste into chat apps)                            */
    /* ------------------------------------------------------------------ */

    @PluginMethod
    public void copyToClipboard(PluginCall call) {
        String filename = safeName(call.getString("filename"), "jigglepaint.gif");
        String mimeType = normalizeMime(call.getString("mimeType"), filename);
        try {
            Context context = getContext();
            byte[] bytes = decodeData(call.getString("data"));
            File sharedDir = new File(context.getCacheDir(), "shared");
            if (!sharedDir.exists() && !sharedDir.mkdirs()) {
                throw new Exception("Could not create the share cache folder");
            }
            File file = new File(sharedDir, filename);
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(bytes);
                out.flush();
            }
            Uri uri = FileProvider.getUriForFile(
                context,
                context.getPackageName() + ".fileprovider",
                file
            );
            ClipboardManager clipboard =
                (ClipboardManager) context.getSystemService(Context.CLIPBOARD_SERVICE);
            ClipData clip = new ClipData(
                new ClipDescription(filename, new String[] { mimeType }),
                new ClipData.Item(uri)
            );
            clipboard.setPrimaryClip(clip);

            JSObject result = new JSObject();
            result.put("copied", true);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Could not copy the file: " + error.getMessage(), error);
        }
    }

    /* ------------------------------------------------------------------ */
    /* Which share targets are installed?                                  */
    /* ------------------------------------------------------------------ */

    @PluginMethod
    public void getShareTargets(PluginCall call) {
        JSObject apps = new JSObject();
        PackageManager packageManager = getContext().getPackageManager();
        for (String packageName : KNOWN_TARGETS) {
            boolean installed = false;
            try {
                packageManager.getPackageInfo(packageName, 0);
                installed = true;
            } catch (PackageManager.NameNotFoundException ignored) {
                installed = false;
            }
            apps.put(packageName, installed);
        }
        JSObject result = new JSObject();
        result.put("apps", apps);
        call.resolve(result);
    }
}
