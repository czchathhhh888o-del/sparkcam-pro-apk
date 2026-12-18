package com.spark3d.launcher;

import android.Manifest;
import android.app.WallpaperManager;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Rect;
import android.graphics.drawable.BitmapDrawable;
import android.graphics.drawable.Drawable;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.util.Range;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import java.io.ByteArrayOutputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    private static final int CAMERA_PERMISSION_REQUEST_CODE = 1001;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        List<String> needed = new ArrayList<>();
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.CAMERA);
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.RECORD_AUDIO);
        }
        if (!needed.isEmpty()) {
            ActivityCompat.requestPermissions(
                    this,
                    needed.toArray(new String[0]),
                    CAMERA_PERMISSION_REQUEST_CODE
            );
        }
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            webView.setBackgroundColor(Color.parseColor("#050608"));
            webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
            WebSettings settings = webView.getSettings();
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setDomStorageEnabled(true);
            webView.addJavascriptInterface(new SparkNativeBridge(), "SparkNative");
        }
    }

    public class SparkNativeBridge {

        @JavascriptInterface
        public boolean isNativeAndroid() {
            return true;
        }

        @JavascriptInterface
        public String getCamera2Info() {
            JSONObject out = new JSONObject();
            try {
                CameraManager cm = (CameraManager) getSystemService(Context.CAMERA_SERVICE);
                if (cm == null) {
                    out.put("available", false);
                    return out.toString();
                }
                String[] ids = cm.getCameraIdList();
                int maxFps = 30;
                float maxZoom = 1.0f;
                int sensorW = 0;
                int sensorH = 0;
                String hwLevel = "LEGACY";

                for (String id : ids) {
                    CameraCharacteristics cc = cm.getCameraCharacteristics(id);
                    Integer facing = cc.get(CameraCharacteristics.LENS_FACING);
                    if (facing != null && facing == CameraCharacteristics.LENS_FACING_BACK) {
                        Float mz = cc.get(CameraCharacteristics.SCALER_AVAILABLE_MAX_DIGITAL_ZOOM);
                        if (mz != null && mz > maxZoom) maxZoom = mz;
                        Rect arr = cc.get(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE);
                        if (arr != null) {
                            sensorW = arr.width();
                            sensorH = arr.height();
                        }
                        Range<Integer>[] fpsRanges = cc.get(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES);
                        if (fpsRanges != null) {
                            for (Range<Integer> r : fpsRanges) {
                                if (r.getUpper() > maxFps) maxFps = r.getUpper();
                            }
                        }
                        Integer lvl = cc.get(CameraCharacteristics.INFO_SUPPORTED_HARDWARE_LEVEL);
                        if (lvl != null) {
                            if (lvl == CameraCharacteristics.INFO_SUPPORTED_HARDWARE_LEVEL_3) hwLevel = "LEVEL_3";
                            else if (lvl == CameraCharacteristics.INFO_SUPPORTED_HARDWARE_LEVEL_FULL) hwLevel = "FULL";
                            else if (lvl == CameraCharacteristics.INFO_SUPPORTED_HARDWARE_LEVEL_LIMITED) hwLevel = "LIMITED";
                        }
                        break;
                    }
                }

                out.put("available", true);
                out.put("cameraCount", ids.length);
                out.put("maxZoom", Math.round(maxZoom * 10f) / 10f);
                out.put("maxFps", maxFps);
                out.put("sensorWidth", sensorW);
                out.put("sensorHeight", sensorH);
                out.put("hardwareLevel", hwLevel);
            } catch (Exception e) {
                try {
                    out.put("available", false);
                } catch (Exception ignored) {
                }
            }
            return out.toString();
        }

        @JavascriptInterface
        public boolean saveMediaToGallery(String dataUrlOrBase64, String filename, String mimeType) {
            try {
                if (dataUrlOrBase64 == null || dataUrlOrBase64.isEmpty()) return false;
                String base64 = dataUrlOrBase64.contains(",")
                        ? dataUrlOrBase64.substring(dataUrlOrBase64.indexOf(",") + 1)
                        : dataUrlOrBase64;
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                boolean isVideo = mimeType != null && mimeType.startsWith("video/");

                ContentResolver resolver = getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, filename);
                values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType != null ? mimeType : "image/jpeg");

                Uri collection;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    values.put(
                            MediaStore.MediaColumns.RELATIVE_PATH,
                            isVideo
                                    ? Environment.DIRECTORY_MOVIES + "/SparkCamPro"
                                    : Environment.DIRECTORY_PICTURES + "/SparkCamPro"
                    );
                    collection = isVideo
                            ? MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
                            : MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY);
                } else {
                    collection = isVideo
                            ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI
                            : MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
                }

                Uri uri = resolver.insert(collection, values);
                if (uri == null) return false;
                try (OutputStream os = resolver.openOutputStream(uri)) {
                    if (os == null) return false;
                    os.write(bytes);
                    os.flush();
                }
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean saveThemeAssets(
                String wallpaperDataUrl,
                String characterDataUrl,
                String accentHex,
                float scale,
                float offsetX,
                float offsetY,
                float depth,
                float overlayOpacity,
                String particleEffect,
                boolean includeCharacterInWallpaper
        ) {
            boolean saved = SparkThemeStore.saveThemeAssets(
                    getApplicationContext(),
                    wallpaperDataUrl,
                    characterDataUrl,
                    accentHex,
                    scale,
                    offsetX,
                    offsetY,
                    depth,
                    overlayOpacity,
                    particleEffect,
                    includeCharacterInWallpaper
            );
            if (saved && SparkOverlayService.isRunning) {
                Intent refreshIntent = new Intent(MainActivity.this, SparkOverlayService.class);
                refreshIntent.setAction(SparkOverlayService.ACTION_REFRESH);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(refreshIntent);
                } else {
                    startService(refreshIntent);
                }
            }
            return saved;
        }

        @JavascriptInterface
        public boolean applyLiveWallpaper() {
            try {
                Intent intent = new Intent(WallpaperManager.ACTION_CHANGE_LIVE_WALLPAPER);
                intent.putExtra(
                        WallpaperManager.EXTRA_LIVE_WALLPAPER_COMPONENT,
                        new ComponentName(MainActivity.this, SparkLiveWallpaperService.class)
                );
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
                return true;
            } catch (Exception e) {
                try {
                    Intent chooser = new Intent(WallpaperManager.ACTION_LIVE_WALLPAPER_CHOOSER);
                    chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(chooser);
                    return true;
                } catch (Exception ignored) {
                    return false;
                }
            }
        }

        @JavascriptInterface
        public boolean hasOverlayPermission() {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
            return Settings.canDrawOverlays(MainActivity.this);
        }

        @JavascriptInterface
        public boolean requestOverlayPermission() {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    Intent intent = new Intent(
                            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                            Uri.parse("package:" + getPackageName())
                    );
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                    return true;
                }
                return true;
            } catch (Exception e) {
                return openSystemSettings();
            }
        }

        @JavascriptInterface
        public boolean startOverAppsOverlay() {
            if (!hasOverlayPermission()) {
                return false;
            }
            try {
                Intent intent = new Intent(MainActivity.this, SparkOverlayService.class);
                intent.setAction(SparkOverlayService.ACTION_START);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(intent);
                } else {
                    startService(intent);
                }
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean stopOverAppsOverlay() {
            try {
                Intent intent = new Intent(MainActivity.this, SparkOverlayService.class);
                stopService(intent);
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean isOverAppsOverlayRunning() {
            return SparkOverlayService.isRunning;
        }

        @JavascriptInterface
        public boolean setWallpaperBase64(final String dataUrl, final String target) {
            try {
                if (dataUrl == null || dataUrl.isEmpty()) return false;
                String base64 = dataUrl.contains(",") ? dataUrl.split(",")[1] : dataUrl;
                byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
                final Bitmap bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                if (bitmap == null) return false;

                new Thread(new Runnable() {
                    @Override
                    public void run() {
                        try {
                            WallpaperManager wm = WallpaperManager.getInstance(getApplicationContext());
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                                int flags = WallpaperManager.FLAG_SYSTEM | WallpaperManager.FLAG_LOCK;
                                if ("home".equals(target)) {
                                    flags = WallpaperManager.FLAG_SYSTEM;
                                } else if ("lock".equals(target)) {
                                    flags = WallpaperManager.FLAG_LOCK;
                                }
                                wm.setBitmap(bitmap, null, true, flags);
                            } else {
                                wm.setBitmap(bitmap);
                            }
                        } catch (Exception ignored) {
                        }
                    }
                }).start();
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public String getInstalledAppsJson() {
            JSONArray array = new JSONArray();
            try {
                PackageManager pm = getPackageManager();
                Intent mainIntent = new Intent(Intent.ACTION_MAIN, null);
                mainIntent.addCategory(Intent.CATEGORY_LAUNCHER);
                List<ResolveInfo> apps = pm.queryIntentActivities(mainIntent, 0);
                Collections.sort(apps, new Comparator<ResolveInfo>() {
                    @Override
                    public int compare(ResolveInfo a, ResolveInfo b) {
                        CharSequence la = a.loadLabel(pm);
                        CharSequence lb = b.loadLabel(pm);
                        return la.toString().compareToIgnoreCase(lb.toString());
                    }
                });

                String selfPkg = getPackageName();
                for (ResolveInfo info : apps) {
                    String pkg = info.activityInfo.packageName;
                    if (pkg.equals(selfPkg)) continue;

                    JSONObject obj = new JSONObject();
                    obj.put("label", info.loadLabel(pm).toString());
                    obj.put("packageName", pkg);

                    try {
                        Drawable icon = info.loadIcon(pm);
                        Bitmap bmp = drawableToScaledBitmap(icon, 84);
                        ByteArrayOutputStream out = new ByteArrayOutputStream();
                        bmp.compress(Bitmap.CompressFormat.PNG, 85, out);
                        String b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
                        obj.put("iconDataUrl", "data:image/png;base64," + b64);
                    } catch (Exception ignored) {
                    }

                    array.put(obj);
                }
            } catch (Exception ignored) {
            }
            return array.toString();
        }

        @JavascriptInterface
        public boolean launchApp(String packageName) {
            try {
                if (packageName == null || packageName.isEmpty()) return false;
                Intent launch = getPackageManager().getLaunchIntentForPackage(packageName);
                if (launch == null) return false;
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(launch);
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean openDefaultHomeSettings() {
            try {
                Intent intent = new Intent(Settings.ACTION_HOME_SETTINGS);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
                return true;
            } catch (Exception e) {
                return openSystemSettings();
            }
        }

        @JavascriptInterface
        public boolean openSystemSettings() {
            try {
                Intent intent = new Intent(Settings.ACTION_SETTINGS);
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
                return true;
            } catch (Exception e) {
                return false;
            }
        }

        private Bitmap drawableToScaledBitmap(Drawable drawable, int size) {
            if (drawable instanceof BitmapDrawable && ((BitmapDrawable) drawable).getBitmap() != null) {
                return Bitmap.createScaledBitmap(((BitmapDrawable) drawable).getBitmap(), size, size, true);
            }
            Bitmap bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bitmap);
            drawable.setBounds(0, 0, canvas.getWidth(), canvas.getHeight());
            drawable.draw(canvas);
            return bitmap;
        }
    }
}
