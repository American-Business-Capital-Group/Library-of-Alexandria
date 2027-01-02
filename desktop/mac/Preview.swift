import AppKit
import WebKit

// Keep the original web view alive while the reader opens an edition. WebKit
// shares its own session store, so no cookie is copied into a URL or native code.
@MainActor
final class EditionPreview: NSObject, WKNavigationDelegate {
    private final class Sheet: NSPanel {
        override func performClose(_ sender: Any?) { sheetParent?.endSheet(self) }
        override func cancelOperation(_ sender: Any?) { performClose(sender) }
    }

    private let edition: URL
    private let panel: Sheet
    private let viewer: WKWebView
    private let status = NSTextField(wrappingLabelWithString: "Opening PDF…")

    init(edition: URL, store: WKWebsiteDataStore, size: NSSize) {
        self.edition = edition
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = store
        configuration.defaultWebpagePreferences.allowsContentJavaScript = false
        viewer = WKWebView(frame: .zero, configuration: configuration)
        panel = Sheet(contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled, .resizable],
                      backing: .buffered, defer: false)
        super.init()
        panel.title = "PDF preview"
        panel.isReleasedWhenClosed = false
        panel.minSize = NSSize(width: 380, height: 300)
        let root = NSView(frame: NSRect(origin: .zero, size: size))
        let done = NSButton(title: "Return to reader", target: panel, action: #selector(NSWindow.performClose(_:)))
        done.keyEquivalent = "\u{1b}"
        viewer.navigationDelegate = self
        viewer.allowsMagnification = true
        viewer.isHidden = true
        for view in [viewer, status, done] as [NSView] {
            view.translatesAutoresizingMaskIntoConstraints = false
            root.addSubview(view)
        }
        NSLayoutConstraint.activate([
            done.topAnchor.constraint(equalTo: root.topAnchor, constant: 10),
            done.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -14),
            viewer.topAnchor.constraint(equalTo: done.bottomAnchor, constant: 10),
            viewer.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            viewer.leadingAnchor.constraint(equalTo: root.leadingAnchor),
            viewer.trailingAnchor.constraint(equalTo: root.trailingAnchor),
            status.centerXAnchor.constraint(equalTo: root.centerXAnchor),
            status.centerYAnchor.constraint(equalTo: root.centerYAnchor),
            status.widthAnchor.constraint(lessThanOrEqualTo: root.widthAnchor, constant: -48)
        ])
        panel.contentView = root
    }

    func present(on window: NSWindow, completion: @escaping () -> Void) {
        window.beginSheet(panel) { [self] _ in
            viewer.navigationDelegate = nil
            viewer.stopLoading()
            panel.orderOut(nil)
            completion()
        }
        viewer.load(URLRequest(url: edition, timeoutInterval: 30))
    }

    private func failed() {
        status.stringValue = "Couldn’t open this PDF. Return to the reader and check your connection or sign-in."
        viewer.isHidden = true
        status.isHidden = false
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard !action.shouldPerformDownload, action.targetFrame?.isMainFrame == true,
              Destination.editionURL(action.request)?.path == edition.path else {
            if webView.isHidden { failed() }
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        guard response.isForMainFrame, response.canShowMIMEType,
              Destination.previewAllowed(response.response, for: edition) else {
            failed()
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        status.isHidden = true
        viewer.isHidden = false
        panel.makeFirstResponder(viewer)
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { failed() }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { failed() }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { failed() }
}
