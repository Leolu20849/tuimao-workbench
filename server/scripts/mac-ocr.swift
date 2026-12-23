import Foundation
import Vision
import ImageIO

struct LineBox {
    let text: String
    let minX: CGFloat
    let maxX: CGFloat
    let midY: CGFloat
    let height: CGFloat
}

struct PageResult: Encodable {
    let path: String
    let text: String
    let lineCount: Int
    let durationMs: Int
    let error: String?
}

struct OutputPayload: Encodable {
    let ok: Bool
    let pages: [PageResult]
    let combinedText: String
    let totalDurationMs: Int
}

func recognizeImage(at path: String) -> PageResult {
    let start = DispatchTime.now()
    let url = URL(fileURLWithPath: path)
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
          let cgImage = CGImageSourceCreateImageAtIndex(src, 0, nil) else {
        let elapsed = Int((DispatchTime.now().uptimeNanoseconds - start.uptimeNanoseconds) / 1_000_000)
        return PageResult(path: path, text: "", lineCount: 0, durationMs: elapsed, error: "Failed to load image")
    }

    var boxes: [LineBox] = []
    var recognitionError: Error?

    let request = VNRecognizeTextRequest { req, err in
        if let err = err {
            recognitionError = err
            return
        }
        guard let observations = req.results as? [VNRecognizedTextObservation] else { return }
        for obs in observations {
            guard let top = obs.topCandidates(1).first else { continue }
            let str = top.string.trimmingCharacters(in: .whitespacesAndNewlines)
            if str.isEmpty { continue }
            let bb = obs.boundingBox
            boxes.append(LineBox(
                text: str,
                minX: bb.minX,
                maxX: bb.maxX,
                midY: bb.midY,
                height: max(bb.height, 0.008)
            ))
        }
    }

    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = true
    request.recognitionLanguages = ["zh-Hans", "en-US"]
    if #available(macOS 13.0, *) {
        request.automaticallyDetectsLanguage = true
    }

    let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
    do {
        try handler.perform([request])
    } catch {
        recognitionError = error
    }

    let elapsed = Int((DispatchTime.now().uptimeNanoseconds - start.uptimeNanoseconds) / 1_000_000)
    if let err = recognitionError {
        return PageResult(path: path, text: "", lineCount: 0, durationMs: elapsed, error: err.localizedDescription)
    }

    // Group observations into visual reading rows (top-to-bottom, left-to-right)
    let sorted = boxes.sorted { a, b in
        if abs(a.midY - b.midY) > 0.001 {
            return a.midY > b.midY
        }
        return a.minX < b.minX
    }

    var rows: [[LineBox]] = []
    for box in sorted {
        var placed = false
        for i in 0..<rows.count {
            let ref = rows[i][0]
            let tolerance = max(ref.height, box.height) * 0.58
            if abs(ref.midY - box.midY) <= tolerance {
                rows[i].append(box)
                placed = true
                break
            }
        }
        if !placed {
            rows.append([box])
        }
    }

    let lines: [String] = rows.map { row in
        let ordered = row.sorted { $0.minX < $1.minX }
        return ordered.map { $0.text }.joined(separator: "  ")
    }

    let text = lines.joined(separator: "\n")
    return PageResult(path: path, text: text, lineCount: lines.count, durationMs: elapsed, error: nil)
}

let totalStart = DispatchTime.now()
let args = Array(CommandLine.arguments.dropFirst())
if args.isEmpty {
    let empty = OutputPayload(ok: false, pages: [], combinedText: "", totalDurationMs: 0)
    if let data = try? JSONEncoder().encode(empty), let str = String(data: data, encoding: .utf8) {
        print(str)
    }
    exit(1)
}

var results: [PageResult] = []
for arg in args {
    results.append(recognizeImage(at: arg))
}

let combined: String
if results.count == 1 {
    combined = results[0].text
} else {
    combined = results.enumerated()
        .filter { !$0.element.text.isEmpty }
        .map { "【第 \($0.offset + 1) 屏】\n\($0.element.text)" }
        .joined(separator: "\n\n")
}

let totalMs = Int((DispatchTime.now().uptimeNanoseconds - totalStart.uptimeNanoseconds) / 1_000_000)
let payload = OutputPayload(
    ok: !combined.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
    pages: results,
    combinedText: combined,
    totalDurationMs: totalMs
)

let encoder = JSONEncoder()
if let data = try? encoder.encode(payload), let json = String(data: data, encoding: .utf8) {
    print(json)
} else {
    print("{\"ok\":false,\"pages\":[],\"combinedText\":\"\",\"totalDurationMs\":0}")
    exit(1)
}
