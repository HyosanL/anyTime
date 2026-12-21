import UIKit
import WebKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    private let curtain = UIView()
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let w = UIWindow(frame: UIScreen.main.bounds)
        window = w
        w.rootViewController = ServiceView()
        w.makeKeyAndVisible()
        curtain.backgroundColor = .systemBackground
        curtain.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        curtain.frame = w.bounds
        w.addSubview(curtain)
        NotificationCenter.default.addObserver(self, selector: #selector(refresh), name: UIScreen.capturedDidChangeNotification, object: nil)
        return true
    }
    func applicationWillResignActive(_ application: UIApplication) { cover(true) }
    func applicationDidBecomeActive(_ application: UIApplication) { refresh() }
    @objc private func refresh() { cover(UIApplication.shared.applicationState != .active || UIScreen.main.isCaptured) }
    private func cover(_ on: Bool) {
        if on { window?.bringSubviewToFront(curtain) }
        curtain.isHidden = !on
        window?.rootViewController?.view.accessibilityElementsHidden = on
    }
}

final class ServiceView: UIViewController, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private let host = "anytime.rokafa.app"
    private var origin: URL { URL(string: "https://" + host + "/")! }
    private var web: WKWebView!
    private var downloads: [ObjectIdentifier:URL] = [:]
    private func allowed(_ url: URL?) -> Bool {
        guard let url else { return false }
        return url.scheme == "https" && url.host == host && url.port == nil && url.user == nil && url.password == nil
    }
    override func loadView() {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.websiteDataStore = .default()
        let source = "if(location.origin==='https://anytime.rokafa.app') Object.defineProperty(navigator,'standalone',{value:true,configurable:true})"
        config.userContentController.addUserScript(WKUserScript(source:source,injectionTime:.atDocumentStart,forMainFrameOnly:true))
        web = WKWebView(frame:.zero, configuration:config)
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        view = web
        web.load(URLRequest(url:origin))
    }
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = a.request.url
        if a.targetFrame?.isMainFrame == false {
            decisionHandler(["https","about","blob"].contains(url?.scheme ?? "") ? .allow : .cancel)
            return
        }
        if a.shouldPerformDownload && a.sourceFrame.isMainFrame && allowed(w.url) &&
            (allowed(url) || url?.absoluteString.hasPrefix("blob:https://anytime.rokafa.app/") == true) {
            decisionHandler(.download)
            return
        }
        if allowed(url) {
            if a.targetFrame == nil { decisionHandler(.cancel); w.load(a.request) }
            else { decisionHandler(.allow) }
            return
        }
        decisionHandler(.cancel)
        if let url, a.navigationType == .linkActivated, a.sourceFrame.isMainFrame,
            allowed(w.url), ["https","mailto"].contains(url.scheme ?? "") {
            UIApplication.shared.open(url)
        }
    }
    func webView(_ w: WKWebView, decidePolicyFor r: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        guard r.isForMainFrame else { decisionHandler(.allow); return }
        guard allowed(r.response.url) else { decisionHandler(.cancel); return }
        let disposition = (r.response as? HTTPURLResponse)?.value(forHTTPHeaderField:"Content-Disposition")?.lowercased() ?? ""
        decisionHandler(!r.canShowMIMEType || disposition.contains("attachment") ? .download : .allow)
    }
    func webView(_ w: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ w: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        guard allowed(web.url), allowed(response.url) || response.url?.absoluteString.hasPrefix("blob:https://anytime.rokafa.app/") == true else {
            completionHandler(nil); return
        }
        let ext = (suggestedFilename as NSString).pathExtension.lowercased()
        guard ["jpg","jpeg","png","heic","webp","mp4","zip","pdf"].contains(ext) else { completionHandler(nil); return }
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).appendingPathExtension(ext)
        downloads[ObjectIdentifier(download)] = url
        completionHandler(url)
    }
    func downloadDidFinish(_ download: WKDownload) {
        guard let url = downloads.removeValue(forKey:ObjectIdentifier(download)) else { return }
        guard allowed(web.url), presentedViewController == nil else { try? FileManager.default.removeItem(at:url); return }
        let sheet = UIActivityViewController(activityItems:[url],applicationActivities:nil)
        sheet.completionWithItemsHandler = { _,_,_,_ in try? FileManager.default.removeItem(at:url) }
        sheet.popoverPresentationController?.sourceView = view
        present(sheet,animated:true)
    }
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let url = downloads.removeValue(forKey:ObjectIdentifier(download)) { try? FileManager.default.removeItem(at:url) }
    }
    func webView(_ w: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard (error as NSError).code != NSURLErrorCancelled, presentedViewController == nil else { return }
        let alert = UIAlertController(title:"연결을 확인해 주세요", message:nil, preferredStyle:.alert)
        alert.addAction(UIAlertAction(title:"다시 시도",style:.default) { [weak self] _ in
            guard let self else { return }
            self.web.load(URLRequest(url:self.origin))
        })
        present(alert,animated:true)
    }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { w.reload() }
    func webView(_ w: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(false && frame.isMainFrame && allowed(w.url) && origin.host == host && origin.protocol == "https" && type == .camera ? .prompt : .deny)
    }
    func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard frame.isMainFrame, allowed(w.url), presentedViewController == nil else { completionHandler(false); return }
        let a = UIAlertController(title:nil,message:message,preferredStyle:.alert)
        a.addAction(UIAlertAction(title:"확인",style:.default) { _ in completionHandler(true) })
        a.addAction(UIAlertAction(title:"취소",style:.cancel) { _ in completionHandler(false) })
        present(a,animated:true)
    }
    func webView(_ w: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        guard frame.isMainFrame, allowed(w.url), presentedViewController == nil else { completionHandler(nil); return }
        let a = UIAlertController(title:nil,message:prompt,preferredStyle:.alert)
        a.addTextField { $0.text = defaultText }
        a.addAction(UIAlertAction(title:"확인",style:.default) { [weak a] _ in completionHandler(a?.textFields?.first?.text ?? "") })
        a.addAction(UIAlertAction(title:"취소",style:.cancel) { _ in completionHandler(nil) })
        present(a,animated:true)
    }
    func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        guard frame.isMainFrame, allowed(w.url), presentedViewController == nil else { completionHandler(); return }
        let a = UIAlertController(title:nil,message:message,preferredStyle:.alert)
        a.addAction(UIAlertAction(title:"확인",style:.default) { _ in completionHandler() })
        present(a,animated:true)
    }
}
