// 여러 PDF를 순서대로 하나로 합친다. 사용법: swift merge.swift <결과.pdf> <입력.pdf>...
import PDFKit
let args = CommandLine.arguments
let out = PDFDocument()
for path in args.dropFirst(2) {
    guard let doc = PDFDocument(url: URL(fileURLWithPath: path)) else { fatalError("cannot open \(path)") }
    for i in 0..<doc.pageCount { out.insert(doc.page(at: i)!, at: out.pageCount) }
}
out.write(to: URL(fileURLWithPath: args[1]))
print("\(args[1]): \(out.pageCount) pages")
