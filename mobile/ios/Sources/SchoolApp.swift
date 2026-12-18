import UIKit
import SwiftUI
import WebKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let window = UIWindow(frame: UIScreen.main.bounds)
        #if DEBUG
        window.rootViewController = UIHostingController(rootView: PreviewScreen())
        #else
        window.rootViewController = Portal()
        #endif
        window.makeKeyAndVisible()
        self.window = window
        return true
    }
}

final class Portal: UIViewController, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private let home = URL(string: "https://anytime.rokafa.app/")!
    private var web: WKWebView!
    private var files: [ObjectIdentifier: URL] = [:]
    override func loadView() {
        let config = WKWebViewConfiguration()
        config.applicationNameForUserAgent = "Mobile AnyTimeIOS/1"
        config.allowsInlineMediaPlayback = true
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        view = web
        web.load(URLRequest(url: home))
    }

    private func trusted(_ url: URL?) -> Bool {
        guard let u = url else { return false }
        return u.scheme == "https" && u.host == home.host && u.port == nil && u.user == nil && u.password == nil
    }

    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler answer: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        if action.targetFrame?.isMainFrame == false {
            // Verification providers may load isolated HTTPS subframes.
            answer(url?.scheme == "https" || url?.absoluteString == "about:blank" ? .allow : .cancel)
            return
        }
        let local = trusted(url)
        let blob = url?.absoluteString.hasPrefix(home.absoluteString.replacingOccurrences(of: "https:", with: "blob:https:")) == true
        if action.shouldPerformDownload && (local || blob) && action.sourceFrame.isMainFrame && trusted(view.url) {
            answer(.download)
            return
        }
        if local && action.targetFrame != nil { answer(.allow); return }
        answer(.cancel)
        guard let url = url, action.sourceFrame.isMainFrame, trusted(view.url),
              action.navigationType == .linkActivated else { return }
        if local { view.load(action.request) }
        else if url.scheme == "https" || url.scheme == "mailto" { UIApplication.shared.open(url) }
    }

    func webView(_ view: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler answer: @escaping (WKNavigationResponsePolicy) -> Void) {
        guard response.isForMainFrame else { answer(.allow); return }
        guard trusted(response.response.url) else { answer(.cancel); return }
        let disposition = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition") ?? ""
        answer(disposition.lowercased().hasPrefix("attachment") || !response.canShowMIMEType ? .download : .allow)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler finish: @escaping (URL?) -> Void) {
        let name = (suggestedFilename as NSString).lastPathComponent
        guard !name.isEmpty, !name.hasPrefix("."), trusted(web.url) else { finish(nil); return }
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: false)
            let file = dir.appendingPathComponent(name)
            files[ObjectIdentifier(download)] = file
            finish(file)
        } catch { finish(nil) }
    }
    func downloadDidFinish(_ download: WKDownload) {
        guard let file = files.removeValue(forKey: ObjectIdentifier(download)) else { return }
        let cleanup = { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
        guard presentedViewController == nil, trusted(web.url) else { _ = cleanup(); return }
        let share = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        share.popoverPresentationController?.sourceView = web
        share.completionWithItemsHandler = { _,_,_,_ in _ = cleanup() }
        present(share, animated: true)
    }
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let file = files.removeValue(forKey: ObjectIdentifier(download)) {
            try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
        }
        notice("다운로드를 완료하지 못했어요.", cancel: false) { _ in }
    }
    private func notice(_ text: String, cancel: Bool, reply: @escaping (Bool) -> Void) {
        guard presentedViewController == nil else { reply(false); return }
        let alert = UIAlertController(title: "애타 · AnyTime", message: text, preferredStyle: .alert)
        if cancel { alert.addAction(UIAlertAction(title: "취소", style: .cancel) { _ in reply(false) }) }
        alert.addAction(UIAlertAction(title: "확인", style: .default) { _ in reply(true) })
        present(alert, animated: true)
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        guard (error as NSError).code != NSURLErrorCancelled else { return }
        notice("연결을 확인하고 다시 시도해 주세요.", cancel: false) { [weak self] _ in
            guard let self = self else { return }
            self.web.load(URLRequest(url: self.home))
        }
    }
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler done: @escaping () -> Void) {
        guard frame.isMainFrame && trusted(webView.url) else { done(); return }
        notice(message, cancel: false) { _ in done() }
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler done: @escaping (Bool) -> Void) {
        guard frame.isMainFrame && trusted(webView.url) else { done(false); return }
        notice(message, cancel: true, reply: done)
    }
}
