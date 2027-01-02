import Foundation

enum Destination {
    static let library = URL(string: "https://libraryofalexandria.si/library")!
    static let start = URL(string: "https://libraryofalexandria.si/")!

    static func isHTTPS(_ url: URL) -> Bool {
        url.scheme?.lowercased() == "https" && url.host?.isEmpty == false &&
            url.user == nil && url.password == nil
    }

    static func isLibrary(_ url: URL) -> Bool {
        isHTTPS(url) && url.host?.lowercased() == library.host &&
            (url.port == nil || url.port == 443)
    }

    enum DownloadPolicy { case navigate, download, cancel }

    static func downloadPolicy(request: URLRequest, requested: Bool, source: URL?, mainFrame: Bool) -> DownloadPolicy {
        // A plain link, including a PDF with a #page fragment, stays in the normal navigation path.
        guard requested else { return .navigate }
        guard mainFrame, let source, isLibrary(source), downloadKind(request) != nil else { return .cancel }
        return .download
    }

    private enum DownloadKind {
        case citations
        case edition(String)
        case archive(String)
    }

    // The reader opens the original in a new browsing context. Accept the
    // optional page fragment there, but never as part of a download request.
    static func editionURL(_ request: URLRequest) -> URL? {
        guard request.httpMethod == "GET", let url = request.url, isLibrary(url),
              let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.percentEncodedQuery == nil,
              parts.percentEncodedPath.range(of: #"^/library/files/[0-9a-f]{64}\.pdf\z"#, options: .regularExpression) != nil
        else { return nil }
        if let fragment = parts.percentEncodedFragment,
           fragment.range(of: #"^page=[1-9][0-9]{0,8}\z"#, options: .regularExpression) == nil { return nil }
        return url
    }

    static func previewAllowed(_ response: URLResponse, for edition: URL) -> Bool {
        guard let http = response as? HTTPURLResponse, let url = http.url,
              editionURL(URLRequest(url: url)) != nil, editionURL(URLRequest(url: edition)) != nil,
              url.path == edition.path, http.mimeType?.lowercased() == "application/pdf",
              http.expectedContentLength != 0 else { return false }
        return http.statusCode == 200 || http.statusCode == 206
    }

    private static func downloadKind(_ request: URLRequest) -> DownloadKind? {
        guard request.httpMethod == "GET", let url = request.url else { return nil }
        let blob = "blob:" + start.absoluteString
        if url.absoluteString.hasPrefix(blob) {
            let id = String(url.absoluteString.dropFirst(blob.count))
            guard id.utf8.count == 36, UUID(uuidString: id) != nil else { return nil }
            return .citations
        }
        guard isLibrary(url), let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.percentEncodedQuery == nil, parts.percentEncodedFragment == nil else { return nil }
        let path = parts.percentEncodedPath
        for platform in ["Mac", "Windows"] {
            let name = "The-Library-of-Alexandria-" + platform + ".zip"
            if path == "/downloads/" + name { return .archive(name) }
        }
        guard editionURL(request) != nil else { return nil }
        return .edition(String(path.dropFirst("/library/files/".count).prefix(16)))
    }

    static func downloadName(for request: URLRequest?, response: URLResponse, suggested: String) -> String? {
        guard let request, let kind = downloadKind(request), let url = request.url,
              response.url?.absoluteString == url.absoluteString, response.expectedContentLength != 0 else { return nil }
        let mime = response.mimeType?.components(separatedBy: ";").first?.trimmingCharacters(in: .whitespaces).lowercased()
        let http = response as? HTTPURLResponse
        if let http, http.statusCode != 200 || http.value(forHTTPHeaderField: "Content-Range") != nil { return nil }
        switch kind {
        case .citations:
            // WebKit synthesizes a response for an object URL. Keep the fixed export name.
            guard mime == "application/x-bibtex" else { return nil }
            return "Library-of-Alexandria-citations.bib"
        case .archive(let name):
            // Never use a suggested filename or let a sign-in page become an installer.
            guard http != nil, mime == "application/zip", response.expectedContentLength > 0 else { return nil }
            return name
        case .edition(let prefix):
            guard http != nil, mime == "application/pdf" else { return nil }
            let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: " _-,()'’–"))
            let stem = suggested.dropLast(4)
            guard suggested.hasSuffix(".pdf"), suggested.utf8.count <= 180,
                  stem.unicodeScalars.first.map(CharacterSet.alphanumerics.contains) == true,
                  stem.unicodeScalars.allSatisfy(allowed.contains) else {
                return "Alexandria-" + prefix + ".pdf"
            }
            return suggested
        }
    }
}
