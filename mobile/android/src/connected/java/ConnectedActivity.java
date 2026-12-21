package app.rokafa.anytime;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.*;
import android.widget.*;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.util.*;

public final class ConnectedActivity extends Activity {
    static final String HOST = "anytime.rokafa.app", ORIGIN = "https://" + HOST;
    private WebView browser;
    private ValueCallback<Uri[]> files;
    private PermissionRequest camera;
    private GeolocationPermissions.Callback location;
    private String locationOrigin;
    private boolean trusted(Uri uri) {
        return uri != null && "https".equals(uri.getScheme()) && HOST.equals(uri.getEncodedAuthority());
    }
    private boolean home() {
        return browser != null && browser.getUrl()!=null && trusted(Uri.parse(browser.getUrl()));
    }
    private boolean granted(String name){return checkSelfPermission(name)==PackageManager.PERMISSION_GRANTED;}
    private void showFailure() {
        if (isFinishing() || isDestroyed()) return;
        new AlertDialog.Builder(this).setMessage("연결을 확인한 뒤 다시 시도해 주세요.")
            .setPositiveButton("다시 시도",(d,w)->browser.loadUrl(ORIGIN+"/"))
            .setNegativeButton("닫기",(d,w)->finish()).show();
    }
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        browser = new WebView(this);
        FrameLayout root = new FrameLayout(this);
        root.addView(browser);
        root.setOnApplyWindowInsetsListener((v,i)->{
            v.setPadding(i.getSystemWindowInsetLeft(),i.getSystemWindowInsetTop(),i.getSystemWindowInsetRight(),i.getSystemWindowInsetBottom());
            return i;
        });
        setContentView(root);
        WebSettings s=browser.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSafeBrowsingEnabled(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setGeolocationEnabled(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(browser,false);
        // This activity already runs standalone. Only suppress the installation prompt
        // for our top-level UI. Authentication and membership stay on the service.
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            new AlertDialog.Builder(this).setMessage("Play 스토어에서 Android System WebView를 업데이트해 주세요.")
                .setPositiveButton("닫기",(d,w)->finish()).setCancelable(false).show();
            return;
        }
        WebViewCompat.addDocumentStartJavaScript(browser,
            "if(top===self)Object.defineProperty(navigator,'standalone',{value:true,configurable:true})",
            Collections.singleton(ORIGIN));
        browser.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){
                Uri u=r.getUrl();
                if(!r.isForMainFrame()) return !"https".equals(u.getScheme()) && !"about".equals(u.getScheme());
                if(trusted(u))return false;
                if(r.hasGesture() && home() && ("https".equals(u.getScheme())||"mailto".equals(u.getScheme()))){
                    try{startActivity(new Intent(Intent.ACTION_VIEW,u).addCategory(Intent.CATEGORY_BROWSABLE));}
                    catch(ActivityNotFoundException e){Toast.makeText(ConnectedActivity.this,"링크를 열 수 없습니다.",Toast.LENGTH_SHORT).show();}
                }
                return true;
            }
            @Override public void onPageStarted(WebView v,String url,android.graphics.Bitmap icon){
                cancelRequests();
                if(!trusted(Uri.parse(url)))v.stopLoading();
            }
            @Override public void onReceivedError(WebView v,WebResourceRequest r,WebResourceError err){
                if(r.isForMainFrame())showFailure();
            }
        });
        browser.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> cb,FileChooserParams opt){
                if(!home() || files!=null)return false;
                files=cb;
                Intent choose=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("image/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE,opt.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE);
                try{startActivityForResult(choose,41);}catch(ActivityNotFoundException e){files=null;cb.onReceiveValue(null);}
                return true;
            }
            @Override public void onGeolocationPermissionsShowPrompt(String origin,GeolocationPermissions.Callback cb){
                if(!home()||!trusted(Uri.parse(origin))||location!=null){cb.invoke(origin,false,false);return;}
                if(granted(Manifest.permission.ACCESS_FINE_LOCATION))cb.invoke(origin,true,false);
                else{location=cb;locationOrigin=origin;requestPermissions(new String[]{
                        Manifest.permission.ACCESS_COARSE_LOCATION,Manifest.permission.ACCESS_FINE_LOCATION},52);}
            }
            @Override public void onGeolocationPermissionsHidePrompt(){location=null;}
        });
        browser.loadUrl(ORIGIN+"/");
    }
    private void cancelRequests(){
        if(files!=null){files.onReceiveValue(null);files=null;}
        if(camera!=null){camera.deny();camera=null;}
        if(location!=null){location.invoke(locationOrigin,false,false);location=null;}
    }
    @Override public void onRequestPermissionsResult(int code,String[] names,int[] results){
        super.onRequestPermissionsResult(code,names,results);
        if(code==52 && location!=null){
            location.invoke(locationOrigin,home()&&granted(Manifest.permission.ACCESS_FINE_LOCATION),false);location=null;
        }
        if(code==51 && camera!=null){
            if(home()&&granted(Manifest.permission.CAMERA))camera.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
            else camera.deny();
            camera=null;
        }
    }
    @Override protected void onActivityResult(int code,int result,Intent data){
        super.onActivityResult(code,result,data);
        if(code!=41||files==null)return;
        ArrayList<Uri> selected=new ArrayList<>();
        if(home()&&result==RESULT_OK&&data!=null){
            ClipData clip=data.getClipData();
            for(int i=0;i<(clip==null?1:clip.getItemCount());i++){
                Uri u=clip==null?data.getData():clip.getItemAt(i).getUri();
                if(u!=null && "content".equals(u.getScheme()) && !getPackageName().equals(u.getAuthority()))selected.add(u);
            }
        }
        files.onReceiveValue(selected.isEmpty()?null:selected.toArray(new Uri[0]));files=null;
    }
    @Override public void onBackPressed(){if(browser.canGoBack())browser.goBack();else finish();}
    @Override protected void onPause(){browser.onPause();super.onPause();}
    @Override protected void onResume(){super.onResume();browser.onResume();}
    @Override protected void onDestroy(){cancelRequests();browser.destroy();super.onDestroy();}
}
