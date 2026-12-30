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
        // Match the escaped path so encoded separators and alternate spellings never qualify.
        let path = parts.percentEncodedPath
        guard path.range(of: #"^/library/files/[0-9a-f]{64}\.pdf\z"#, options: .regularExpression) != nil
        else { return nil }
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
