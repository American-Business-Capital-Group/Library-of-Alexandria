import AppKit
import UniformTypeIdentifiers
import WebKit

@main @MainActor
final class LibraryApp: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKDownloadDelegate {
    private let title = "The Library of Alexandria"
    private var window: NSWindow!
    private var browser: WKWebView!
    private var preview: EditionPreview?
    private let message = NSTextField(labelWithString: "Opening the library…")
    private lazy var retry = NSButton(title: "Try again", target: self, action: #selector(openLibrary))
    private lazy var status = NSStackView(views: [message, retry])

    static func main() {
        let app = NSApplication.shared
        let delegate = LibraryApp()
        app.setActivationPolicy(.regular)
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        browser = WKWebView(frame: .zero, configuration: config)
        browser.navigationDelegate = self
        browser.allowsBackForwardNavigationGestures = true
        browser.allowsMagnification = true
        let root = NSView(frame: NSRect(x: 0, y: 0, width: 1180, height: 800))
        browser.frame = root.bounds
        browser.autoresizingMask = [.width, .height]
        root.addSubview(browser)
        status.orientation = .vertical
        status.spacing = 14
        status.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(status)
        NSLayoutConstraint.activate([
            status.centerXAnchor.constraint(equalTo: root.centerXAnchor),
            status.centerYAnchor.constraint(equalTo: root.centerYAnchor)
        ])
        window = NSWindow(contentRect: root.bounds, styleMask: [.titled, .closable, .resizable, .miniaturizable],
                          backing: .buffered, defer: false)
        window.contentView = root
        window.title = title
        window.minSize = NSSize(width: 560, height: 450)
        window.center()
        window.setFrameAutosaveName("ReadingWindow")
        setMenus()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        openLibrary()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    private func setMenus() {
        let bar = NSMenu()
        func group(_ name: String) -> NSMenu {
            let menu = NSMenu(title: name)
            bar.addItem(withTitle: name, action: nil, keyEquivalent: "").submenu = menu
            return menu
        }
        let main = group(title)
        main.addItem(withTitle: "About " + title, action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        main.addItem(.separator())
        main.addItem(withTitle: "Hide " + title, action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        main.addItem(withTitle: "Quit " + title, action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let edit = group("Edit")
        for (label, action, key) in [("Undo","undo:","z"), ("Redo","redo:","Z"), ("Cut","cut:","x"),
                                     ("Copy","copy:","c"), ("Paste","paste:","v"), ("Select All","selectAll:","a")] {
            edit.addItem(withTitle: label, action: NSSelectorFromString(action), keyEquivalent: key)
        }
        let view = group("View")
        for (name, action, key) in [("Open Library", #selector(openLibrary), "l"), ("Home", #selector(home), ""),
                                    ("Reload", #selector(reload), "r"), ("Back", #selector(back), "["),
                                    ("Forward", #selector(forward), "]"), ("Zoom In", #selector(larger), "="),
                                    ("Zoom Out", #selector(smaller), "-"), ("Actual Size", #selector(resetSize), "0")] {
            view.addItem(withTitle: name, action: action, keyEquivalent: key).target = self
        }
        let windows = group("Window")
        windows.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windows.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        NSApp.mainMenu = bar
        NSApp.windowsMenu = windows
    }

    @objc private func openLibrary() {
        guard preview == nil else { return }
        browser.isHidden = true
        status.isHidden = false
        retry.isHidden = true
        message.stringValue = "Opening the library…"
        browser.load(URLRequest(url: Destination.library, timeoutInterval: 30))
    }
    @objc private func home() { if preview == nil { browser.load(URLRequest(url: Destination.start)) } }
    @objc private func reload() {
        guard preview == nil else { return }
        if browser.isHidden { openLibrary() } else { browser.reload() }
    }
    @objc private func back() { if preview == nil { browser.goBack() } }
    @objc private func forward() { if preview == nil { browser.goForward() } }
    @objc private func larger() { browser.pageZoom = min(2, browser.pageZoom + 0.1) }
    @objc private func smaller() { browser.pageZoom = max(0.6, browser.pageZoom - 0.1) }
    @objc private func resetSize() { browser.pageZoom = 1 }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        switch Destination.downloadPolicy(request: action.request, requested: action.shouldPerformDownload,
                                          source: action.sourceFrame.request.url, mainFrame: action.sourceFrame.isMainFrame) {
        case .download: return decisionHandler(.download)
        case .cancel: return decisionHandler(.cancel)
        case .navigate: break
        }
        if Destination.isLibrary(url) {
            if url.path.hasPrefix("/library/files/") {
                decisionHandler(.cancel)
                guard preview == nil, action.navigationType == .linkActivated,
                      action.sourceFrame.isMainFrame, let source = action.sourceFrame.request.url,
                      Destination.isLibrary(source), let edition = Destination.editionURL(action.request)
                else { return }
                let panel = EditionPreview(edition: edition, store: webView.configuration.websiteDataStore,
                    size: NSSize(width: webView.bounds.width - 32, height: webView.bounds.height - 56))
                preview = panel
                panel.present(on: window) { [weak self] in
                    guard let self else { return }
                    self.preview = nil
                    self.window.makeFirstResponder(self.browser)
                }
                return
            }
            if action.targetFrame == nil {
                decisionHandler(.cancel)
                if action.navigationType == .linkActivated { webView.load(action.request) }
                return
            }
            return decisionHandler(.allow)
        }
        decisionHandler(.cancel)
        if action.navigationType == .linkActivated && Destination.isHTTPS(url) {
            NSWorkspace.shared.open(url)
        }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func download(_ download: WKDownload, willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest request: URLRequest, decisionHandler: @escaping (WKDownload.RedirectPolicy) -> Void) {
        decisionHandler(.cancel)
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        guard let name = Destination.downloadName(for: download.originalRequest, response: response,
                                                  suggested: suggestedFilename) else {
            completionHandler(nil)
            downloadFailed()
            return
        }
        let panel = NSSavePanel()
        let ext = (name as NSString).pathExtension
        if let type = UTType(filenameExtension: ext) { panel.allowedContentTypes = [type] }
        panel.nameFieldStringValue = name
        panel.beginSheetModal(for: window) { result in
            guard result == .OK, let file = panel.url, file.isFileURL else { return completionHandler(nil) }
            guard file.pathExtension.lowercased() == ext, !FileManager.default.fileExists(atPath: file.path) else {
                completionHandler(nil)
                self.downloadFailed("Choose an unused filename ending in ." + ext + " and try again.")
                return
            }
            completionHandler(file)
        }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if (error as? URLError)?.code != .cancelled { downloadFailed() }
    }

    private func downloadFailed(_ hint: String = "Check your connection and sign in again if necessary.") {
        let alert = NSAlert()
        alert.messageText = "Couldn’t save the download."
        alert.informativeText = hint
        alert.beginSheetModal(for: window)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let url = webView.url, Destination.isLibrary(url) else { return }
        status.isHidden = true
        browser.isHidden = false
        window.makeFirstResponder(browser)
    }

    private func failed(_ error: Error? = nil) {
        if let error, (error as NSError).domain == NSURLErrorDomain && (error as NSError).code == NSURLErrorCancelled { return }
        message.stringValue = "Couldn’t open the library. Check your internet connection."
        status.isHidden = false
        retry.isHidden = false
        browser.isHidden = true
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { failed(error) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { failed(error) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { failed() }
}
