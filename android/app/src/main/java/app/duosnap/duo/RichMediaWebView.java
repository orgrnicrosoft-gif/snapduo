package app.duosnap.duo;

import android.content.ClipDescription;
import android.content.Context;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.AttributeSet;
import android.util.Base64;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;

import androidx.core.view.inputmethod.EditorInfoCompat;
import androidx.core.view.inputmethod.InputConnectionCompat;
import androidx.core.view.inputmethod.InputContentInfoCompat;

import com.getcapacitor.CapacitorWebView;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Custom CapacitorWebView that declares rich-media MIME support (GIF/WebP/PNG/JPEG)
 * so Gboard / Google Keyboard enables its native GIF & sticker buttons inside text fields.
 */
public class RichMediaWebView extends CapacitorWebView {

    private static final String[] SUPPORTED_MIME_TYPES = new String[] {
        "image/gif",
        "image/webp",
        "image/png",
        "image/jpeg"
    };
    private static final int MAX_BYTES = 20 * 1024 * 1024; // 20 MB cap for JS bridge transfer
    private static final ExecutorService IO_EXECUTOR = Executors.newSingleThreadExecutor();

    public RichMediaWebView(Context context, AttributeSet attrs) {
        super(context, attrs);
    }

    @Override
    public InputConnection onCreateInputConnection(EditorInfo outAttrs) {
        InputConnection ic = super.onCreateInputConnection(outAttrs);
        if (ic == null) {
            return null;
        }

        EditorInfoCompat.setContentMimeTypes(outAttrs, SUPPORTED_MIME_TYPES);

        InputConnectionCompat.OnCommitContentListener callback =
            (InputContentInfoCompat inputContentInfo, int flags, Bundle opts) -> {
                final boolean needPermission =
                    Build.VERSION.SDK_INT >= Build.VERSION_CODES.N_MR1 &&
                    (flags & InputConnectionCompat.INPUT_CONTENT_FLAG_READ_PERMISSION) != 0;

                if (needPermission) {
                    try {
                        inputContentInfo.requestPermission();
                    } catch (Exception e) {
                        return false;
                    }
                }

                final Uri contentUri = inputContentInfo.getContentUri();
                final ClipDescription desc = inputContentInfo.getDescription();
                String resolvedMime = null;
                if (desc != null && desc.getMimeTypeCount() > 0) {
                    resolvedMime = desc.getMimeType(0);
                }
                if (resolvedMime == null || resolvedMime.isEmpty()) {
                    resolvedMime = getContext().getContentResolver().getType(contentUri);
                }
                if (resolvedMime == null || resolvedMime.isEmpty()) {
                    resolvedMime = "image/gif";
                }
                final String mimeType = resolvedMime;
                final String ext = mimeType.contains("webp") ? "webp"
                    : mimeType.contains("png") ? "png"
                    : (mimeType.contains("jpeg") || mimeType.contains("jpg")) ? "jpg"
                    : "gif";
                final String fileName = "keyboard-" + System.currentTimeMillis() + "." + ext;

                IO_EXECUTOR.execute(() -> {
                    byte[] bytes = null;
                    try (InputStream is = getContext().getContentResolver().openInputStream(contentUri)) {
                        if (is != null) {
                            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
                            byte[] chunk = new byte[16 * 1024];
                            int total = 0;
                            int read;
                            while ((read = is.read(chunk)) != -1) {
                                total += read;
                                if (total > MAX_BYTES) {
                                    bytes = null;
                                    break;
                                }
                                buffer.write(chunk, 0, read);
                            }
                            if (total <= MAX_BYTES) {
                                bytes = buffer.toByteArray();
                            }
                        }
                    } catch (Exception ignored) {
                        bytes = null;
                    } finally {
                        if (needPermission) {
                            try {
                                inputContentInfo.releasePermission();
                            } catch (Exception ignored) {
                            }
                        }
                    }

                    if (bytes == null || bytes.length == 0) {
                        return;
                    }

                    final String b64 = Base64.encodeToString(bytes, Base64.NO_WRAP);
                    final String js = "window.dispatchEvent(new CustomEvent('duosnap:keyboard-media', {"
                        + "detail: {"
                        + "base64:" + JSONObject.quote(b64) + ","
                        + "mimeType:" + JSONObject.quote(mimeType) + ","
                        + "name:" + JSONObject.quote(fileName)
                        + "}}));";

                    post(() -> evaluateJavascript(js, null));
                });

                return true;
            };

        return InputConnectionCompat.createWrapper(ic, outAttrs, callback);
    }
}
