import Foundation

@main
struct TestNavigation {
    static func main() {
        for address in ["https://libraryofalexandria.si/library", "https://libraryofalexandria.si:443/sign-in",
                        "https://LIBRARYOFALEXANDRIA.SI/about"] {
            precondition(Destination.isLibrary(URL(string: address)!))
        }
        for address in ["https://abc-angels.com", "https://libraryofalexandria.si.example.org"] {
            let url = URL(string: address)!
            precondition(!Destination.isLibrary(url) && Destination.isHTTPS(url))
        }
        for address in ["https://libraryofalexandria.si:444/", "https://example.org@libraryofalexandria.si/",
                        "file:///tmp/other", "javascript:alert(1)", "http://libraryofalexandria.si/"] {
            precondition(!Destination.isLibrary(URL(string: address)!))
        }
        testDownloads()
        print("Navigation and download checks passed")
    }

    static func testDownloads() {
        let origin = "https://libraryofalexandria.si"
        let hash = String(repeating: "0123456789abcdef", count: 4)
        let path = "/library/files/" + hash + ".pdf"
        let file = URL(string: origin + path)!
        let other = URL(string: "https://example.org" + path)!
        let blobID = "40714097-da73-4bfe-a6b2-8aa0b6457484"
        let blob = URL(string: "blob:" + origin + "/" + blobID)!

        func policy(_ url: URL, _ requested: Bool = true, source: URL? = Destination.library,
                    main: Bool = true, method: String = "GET") -> Destination.DownloadPolicy {
            var request = URLRequest(url: url)
            request.httpMethod = method
            return Destination.downloadPolicy(request: request, requested: requested, source: source, mainFrame: main)
        }
        precondition(policy(file) == .download && policy(blob) == .download)
        precondition(policy(URL(string: origin + ":443" + path)!) == .download)
        precondition(policy(file, false) == .navigate)
        precondition(policy(URL(string: origin + path + "#page=2")!, false) == .navigate)
        precondition(policy(other, false) == .navigate && policy(other) == .cancel)
        precondition(policy(file, source: other) == .cancel && policy(file, source: nil) == .cancel)
        precondition(policy(blob, main: false) == .cancel && policy(file, method: "POST") == .cancel)
        for address in [
            origin + ":444" + path, "https://name@libraryofalexandria.si" + path,
            "http://libraryofalexandria.si" + path, origin + "/other.pdf",
            origin + "/library/files/" + hash.uppercased() + ".pdf",
            origin + "/library/files/" + String(hash.dropLast()) + ".pdf",
            origin + "/library/files/0" + hash + ".pdf", origin + "/library/files%2F" + hash + ".pdf",
            origin + path + "?download=1", origin + path + "#page=2", origin + path + ".app",
            "blob:https://libraryofalexandria.si.example.org/" + blobID,
            "blob:" + origin + "/not-a-blob", "blob:" + origin + "/" + blobID + "?x"
        ] { precondition(policy(URL(string: address)!) == .cancel, address) }

        func response(_ url: URL, status: Int = 200, mime: String = "application/pdf",
                      extra: [String: String] = [:]) -> HTTPURLResponse {
            var headers = ["Content-Type": mime, "Content-Length": "1024"]
            headers.merge(extra) { _, new in new }
            return HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
        }
        let request = URLRequest(url: file)
        let pdf = response(file)
        let page = URL(string: origin + path + "#page=42")!
        precondition(Destination.editionURL(URLRequest(url: page)) == page)
        precondition(Destination.editionURL(request) == file)
        precondition(Destination.previewAllowed(pdf, for: page))
        precondition(Destination.previewAllowed(response(file, status: 206), for: page))
        precondition(!Destination.previewAllowed(response(file, status: 401), for: page))
        precondition(!Destination.previewAllowed(response(file, mime: "text/html"), for: page))
        precondition(!Destination.previewAllowed(response(other), for: page))
        let different = URL(string: origin + "/library/files/" + String(repeating: "a", count: 64) + ".pdf")!
        precondition(!Destination.previewAllowed(response(different), for: page))
        var post = request
        post.httpMethod = "POST"
        precondition(Destination.editionURL(post) == nil)
        for address in [
            origin + path + "#page=0", origin + path + "#page=-1", origin + path + "#page=1&other",
            origin + path + "#page=%32", origin + path + "?next=2", origin + path + ".app",
            origin + path + "#page=1234567890", other.absoluteString, blob.absoluteString,
            origin + "/library/files%2F" + hash + ".pdf"
        ] { precondition(Destination.editionURL(URLRequest(url: URL(string: address)!)) == nil) }

        for key in ["Mac", "Windows"] {
            let name = "The-Library-of-Alexandria-" + key + ".zip"
            let link = URL(string: origin + "/downloads/" + name)!
            let zip = URLRequest(url: link)
            let archive = response(link, mime: "application/zip")
            precondition(policy(link, source: URL(string: origin + "/download")) == .download)
            precondition(policy(link, source: other) == .cancel)
            precondition(policy(link, main: false) == .cancel && policy(link, method: "POST") == .cancel)
            precondition(Destination.downloadName(for: zip, response: archive, suggested: "../Other.app") == name)
            precondition(Destination.downloadName(for: request, response: archive, suggested: name) == nil)
            precondition(Destination.editionURL(zip) == nil)
            for invalid in [
                response(link), response(link, mime: "text/html"),
                response(link, status: 206, mime: "application/zip"),
                response(link, status: 302, mime: "application/zip"),
                response(link, mime: "application/zip", extra: ["Content-Length": "0"]),
                response(link, mime: "application/zip", extra: ["Content-Range": "bytes 0-9/20"]),
                response(URL(string: "https://example.org/downloads/" + name)!, mime: "application/zip")
            ] { precondition(Destination.downloadName(for: zip, response: invalid, suggested: name) == nil) }
            for address in [
                link.absoluteString + "?token=1", link.absoluteString + "#file", link.absoluteString + ".app",
                origin + "/downloads%2F" + name, origin + "/downloads/other.zip",
                "https://example.org/downloads/" + name
            ] { precondition(policy(URL(string: address)!) == .cancel, address) }
        }
        let title = "Café Studies (2nd ed).pdf"
        precondition(Destination.downloadName(for: request, response: pdf, suggested: title) == title)
        for invalidName in ["", ".pdf", ".hidden.pdf", "report.pdf.app", "report.app.pdf", "../book.pdf",
                            "a/b.pdf", "a\\b.pdf", "a:b.pdf", "a\u{202E}b.pdf", "book\n.pdf",
                            String(repeating: "a", count: 200) + ".pdf"] {
            precondition(Destination.downloadName(for: request, response: pdf, suggested: invalidName)
                         == "Alexandria-0123456789abcdef.pdf")
        }
        for invalidResponse in [
            response(other), response(URL(string: origin + "/library/files/" + String(repeating: "f", count: 64) + ".pdf")!),
            response(file, status: 206), response(file, status: 302), response(file, status: 401),
            response(file, status: 404), response(file, status: 500), response(file, mime: "text/html"),
            response(file, extra: ["Content-Length": "0"]), response(file, extra: ["Content-Range": "bytes 0-10/100"]),
            URLResponse(url: file, mimeType: "application/pdf", expectedContentLength: 128, textEncodingName: nil)
        ] { precondition(Destination.downloadName(for: request, response: invalidResponse, suggested: title) == nil) }
        precondition(Destination.downloadName(for: nil, response: pdf, suggested: title) == nil)
        let bib = URLResponse(url: blob, mimeType: "application/x-bibtex;charset=utf-8",
                              expectedContentLength: 130, textEncodingName: "utf-8")
        let export = URLRequest(url: blob)
        precondition(Destination.downloadName(for: export, response: bib, suggested: "untrusted.app")
                     == "Library-of-Alexandria-citations.bib")
        precondition(Destination.downloadName(for: export, response: response(blob), suggested: title) == nil)
        precondition(Destination.downloadName(for: request, response: bib, suggested: title) == nil)
    }
}
