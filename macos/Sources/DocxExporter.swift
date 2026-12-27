import Cocoa
import Foundation
import ImageIO

struct DocxExportOptions {
    var firstLineIndent: Bool = false
    var stripColors: Bool = false
    var remoteHostId: String? = nil
}

/// Pure native Swift OOXML (.docx) generator.
/// Maps TipTap JSON AST into clean, standardized Microsoft Word & WPS Office documents:
/// - SimSun (宋体) for East Asian + Times New Roman for Latin/numbers
/// - Unified 12pt (小四) body, 1.5x line spacing, fixed 0pt before/after paragraph spacing
/// - Real Word Heading1–Heading6 styles (outline navigation & auto-TOC ready)
/// - Real Word multi-level bullet & numbered lists (word/numbering.xml)
/// - Clean tables with repeated headers (tblHeader) and non-splitting rows (cantSplit)
/// - Embedded local/base64 images preserving dragged width & aspect ratio
/// - Native editable Word OMML equations (<m:oMath>) for inline and block LaTeX
final class DocxExporter {
    private struct Relationship {
        let id: String
        let type: String
        let target: String
        let targetMode: String?
    }

    private struct MediaItem {
        let fileName: String
        let ext: String
        let data: Data
    }

    private let baseDir: String?
    private let options: DocxExportOptions

    private var relationships: [Relationship] = []
    private var mediaItems: [MediaItem] = []
    private var nextRelNum = 1
    private var nextDocPrId = 1
    private var orderedNumIds: [Int] = []
    private var nextOrderedNumId = 2 // 1 is reserved for bullet list

    // A4 printable width: 11906 - 1800*2 = 8306 twips ≈ 5,274,000 EMU
    private let pageContentWidthTwips = 8306
    private let maxImageWidthEmu: Int64 = 5_274_000
    private let maxImageHeightEmu: Int64 = 6_800_000

    private init(baseDir: String?, options: DocxExportOptions) {
        self.baseDir = baseDir
        self.options = options
        // Fixed relationships for styles and numbering
        relationships.append(Relationship(
            id: allocRelId(),
            type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles",
            target: "styles.xml",
            targetMode: nil
        ))
        relationships.append(Relationship(
            id: allocRelId(),
            type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering",
            target: "numbering.xml",
            targetMode: nil
        ))
    }

    static func export(
        docJSON: [String: Any],
        baseDir: String?,
        options: DocxExportOptions = DocxExportOptions(),
        to destURL: URL
    ) throws {
        let exporter = DocxExporter(baseDir: baseDir, options: options)
        let data = exporter.buildDocxData(docJSON: docJSON)
        try data.write(to: destURL, options: .atomic)
    }

    static func buildData(
        docJSON: [String: Any],
        baseDir: String?,
        options: DocxExportOptions = DocxExportOptions()
    ) -> Data {
        let exporter = DocxExporter(baseDir: baseDir, options: options)
        return exporter.buildDocxData(docJSON: docJSON)
    }

    private func allocRelId() -> String {
        let id = "rId\(nextRelNum)"
        nextRelNum += 1
        return id
    }

    private func allocDocPrId() -> Int {
        let id = nextDocPrId
        nextDocPrId += 1
        return id
    }

    private func buildDocxData(docJSON: [String: Any]) -> Data {
        let contentNodes = (docJSON["content"] as? [[String: Any]]) ?? []
        var bodyXML = ""
        for node in contentNodes {
            bodyXML.append(renderBlockNode(node, listContext: nil))
        }
        if bodyXML.isEmpty {
            bodyXML = "<w:p><w:pPr><w:pStyle w:val=\"Normal\"/></w:pPr></w:p>"
        }

        let documentXML = buildDocumentXML(bodyXML: bodyXML)
        let stylesXML = buildStylesXML()
        let numberingXML = buildNumberingXML()
        let relsXML = buildDocumentRelsXML()
        let contentTypesXML = buildContentTypesXML()

        let zip = MiniZipWriter()
        zip.addFile(path: "[Content_Types].xml", text: contentTypesXML)
        zip.addFile(path: "_rels/.rels", text: Self.rootRelsXML)
        zip.addFile(path: "word/document.xml", text: documentXML)
        zip.addFile(path: "word/styles.xml", text: stylesXML)
        zip.addFile(path: "word/numbering.xml", text: numberingXML)
        zip.addFile(path: "word/_rels/document.xml.rels", text: relsXML)

        for item in mediaItems {
            // PNG/JPG/WebP are already compressed; store directly for speed & zero quality loss
            let shouldCompress = (item.ext == "bmp" || item.ext == "svg")
            zip.addFile(path: "word/media/\(item.fileName)", data: item.data, compress: shouldCompress)
        }

        return zip.finalize()
    }

    // MARK: - Block Node Rendering

    private struct ListContext {
        let numId: Int
        let level: Int
        let isTask: Bool
        let checked: Bool
    }

    private func renderBlockNode(_ node: [String: Any], listContext: ListContext?) -> String {
        guard let type = node["type"] as? String else { return "" }
        let attrs = (node["attrs"] as? [String: Any]) ?? [:]
        let children = (node["content"] as? [[String: Any]]) ?? []

        switch type {
        case "heading":
            let rawLevel = (attrs["level"] as? Int) ?? (attrs["level"] as? NSNumber)?.intValue ?? 1
            let level = min(max(rawLevel, 1), 6)
            let runs = renderInlineNodes(children)
            return """
            <w:p>
              <w:pPr>
                <w:pStyle w:val="Heading\(level)"/>
                <w:ind w:firstLine="0" w:firstLineChars="0"/>
              </w:pPr>
              \(runs)
            </w:p>
            """

        case "paragraph":
            return renderParagraph(children: children, listContext: listContext, inQuote: false, inTableCell: false)

        case "bulletList":
            let nextLevel = (listContext?.level ?? -1) + 1
            let clampedLevel = min(nextLevel, 8)
            var out = ""
            for item in children {
                let ctx = ListContext(numId: 1, level: clampedLevel, isTask: false, checked: false)
                out.append(renderListItem(item, context: ctx))
            }
            return out

        case "orderedList":
            let nextLevel = (listContext?.level ?? -1) + 1
            let clampedLevel = min(nextLevel, 8)
            let numId: Int
            if let existing = listContext, !existing.isTask, existing.numId >= 2 {
                numId = existing.numId
            } else {
                numId = nextOrderedNumId
                nextOrderedNumId += 1
                orderedNumIds.append(numId)
            }
            var out = ""
            for item in children {
                let ctx = ListContext(numId: numId, level: clampedLevel, isTask: false, checked: false)
                out.append(renderListItem(item, context: ctx))
            }
            return out

        case "taskList":
            let nextLevel = (listContext?.level ?? -1) + 1
            let clampedLevel = min(nextLevel, 8)
            var out = ""
            for item in children {
                let itemAttrs = (item["attrs"] as? [String: Any]) ?? [:]
                let checked = (itemAttrs["checked"] as? Bool) ?? false
                let ctx = ListContext(numId: 0, level: clampedLevel, isTask: true, checked: checked)
                out.append(renderListItem(item, context: ctx))
            }
            return out

        case "blockquote":
            return renderBlockquote(children: children)

        case "codeBlock":
            return renderCodeBlock(children: children)

        case "table":
            return renderTable(rows: children)

        case "image":
            return renderImageParagraph(attrs: attrs)

        case "htmlBlock":
            let rawHtml = (attrs["html"] as? String) ?? ""
            let plainText = rawHtml
                .replacingOccurrences(of: "<[^>]+>", with: " ", options: .regularExpression)
                .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
                .trimmingCharacters(in: .whitespacesAndNewlines)
            guard !plainText.isEmpty else { return "" }
            return """
            <w:p>
              <w:pPr><w:pStyle w:val="Normal"/></w:pPr>
              <w:r><w:t xml:space="preserve">\(escapeXML(plainText))</w:t></w:r>
            </w:p>
            """

        case "blockMath":
            let latex = (attrs["latex"] as? String) ?? ""
            let omml = LatexToOmml.convert(latex, displayMode: true)
            guard !omml.isEmpty else { return "" }
            return """
            <w:p>
              <w:pPr>
                <w:spacing w:before="120" w:after="120" w:line="360" w:lineRule="auto"/>
                <w:ind w:firstLine="0" w:firstLineChars="0"/>
                <w:jc w:val="center"/>
              </w:pPr>
              \(omml)
            </w:p>
            """

        case "horizontalRule":
            return """
            <w:p>
              <w:pPr>
                <w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="CCCCCC"/></w:pBdr>
                <w:spacing w:before="120" w:after="120" w:line="240" w:lineRule="auto"/>
                <w:ind w:firstLine="0" w:firstLineChars="0"/>
              </w:pPr>
            </w:p>
            """

        default:
            var out = ""
            for child in children {
                out.append(renderBlockNode(child, listContext: listContext))
            }
            return out
        }
    }

    private func renderListItem(_ itemNode: [String: Any], context: ListContext) -> String {
        let children = (itemNode["content"] as? [[String: Any]]) ?? []
        var out = ""
        var emittedPrimaryParagraph = false

        for child in children {
            let childType = (child["type"] as? String) ?? ""
            if childType == "paragraph" {
                let inlineChildren = (child["content"] as? [[String: Any]]) ?? []
                if !emittedPrimaryParagraph {
                    out.append(renderParagraph(children: inlineChildren, listContext: context, inQuote: false, inTableCell: false))
                    emittedPrimaryParagraph = true
                } else {
                    // Continuation paragraph inside same list item (aligned with item text, no duplicate bullet)
                    let indentLeft = 420 * (context.level + 1)
                    let runs = renderInlineNodes(inlineChildren)
                    out.append("""
                    <w:p>
                      <w:pPr>
                        <w:pStyle w:val="Normal"/>
                        <w:spacing w:before="0" w:after="0" w:line="360" w:lineRule="auto"/>
                        <w:ind w:left="\(indentLeft)" w:firstLine="0" w:firstLineChars="0"/>
                      </w:pPr>
                      \(runs)
                    </w:p>
                    """)
                }
            } else {
                out.append(renderBlockNode(child, listContext: context))
            }
        }
        return out
    }

    private func renderParagraph(
        children: [[String: Any]],
        listContext: ListContext?,
        inQuote: Bool,
        inTableCell: Bool,
        isHeaderCell: Bool = false,
        cellAlign: String? = nil
    ) -> String {
        // Standalone image inside a paragraph renders cleanly without firstLineIndent
        if children.count == 1, (children[0]["type"] as? String) == "image" {
            let attrs = (children[0]["attrs"] as? [String: Any]) ?? [:]
            return renderImageParagraph(attrs: attrs, inTableCell: inTableCell)
        }

        var pPr = ""
        var prefixRuns = ""

        if let lc = listContext {
            if lc.isTask {
                let left = 420 * (lc.level + 1)
                pPr = """
                <w:pPr>
                  <w:pStyle w:val="Normal"/>
                  <w:spacing w:before="0" w:after="0" w:line="360" w:lineRule="auto"/>
                  <w:ind w:left="\(left)" w:hanging="300" w:firstLineChars="0"/>
                </w:pPr>
                """
                let box = lc.checked ? "☑ " : "☐ "
                prefixRuns = makeTextRun(box, bold: false, italic: false, underline: false, strike: false, code: false, colorHex: lc.checked ? "555555" : nil, bgHex: nil)
            } else {
                pPr = """
                <w:pPr>
                  <w:pStyle w:val="ListParagraph"/>
                  <w:numPr><w:ilvl w:val="\(lc.level)"/><w:numId w:val="\(lc.numId)"/></w:numPr>
                  <w:spacing w:before="0" w:after="0" w:line="360" w:lineRule="auto"/>
                </w:pPr>
                """
            }
        } else if inQuote {
            pPr = """
            <w:pPr>
              <w:pStyle w:val="Quote"/>
              <w:spacing w:before="0" w:after="0" w:line="360" w:lineRule="auto"/>
              <w:ind w:left="360" w:firstLine="0" w:firstLineChars="0"/>
            </w:pPr>
            """
        } else if inTableCell {
            let alignVal: String
            switch cellAlign?.lowercased() {
            case "center": alignVal = "center"
            case "right": alignVal = "right"
            case "left": alignVal = "left"
            default: alignVal = isHeaderCell ? "center" : "left"
            }
            let jc = "<w:jc w:val=\"\(alignVal)\"/>"
            pPr = """
            <w:pPr>
              <w:pStyle w:val="Normal"/>
              <w:spacing w:before="0" w:after="0" w:line="300" w:lineRule="auto"/>
              <w:ind w:firstLine="0" w:firstLineChars="0"/>
              \(jc)
            </w:pPr>
            """
        } else {
            let ind = options.firstLineIndent
                ? "<w:ind w:firstLineChars=\"200\" w:firstLine=\"480\"/>"
                : "<w:ind w:firstLine=\"0\" w:firstLineChars=\"0\"/>"
            pPr = """
            <w:pPr>
              <w:pStyle w:val="Normal"/>
              <w:spacing w:before="0" w:after="0" w:line="360" w:lineRule="auto"/>
              \(ind)
            </w:pPr>
            """
        }

        let runs = renderInlineNodes(children, forceBold: isHeaderCell, defaultColorHex: inQuote ? "555555" : nil)
        return "<w:p>\(pPr)\(prefixRuns)\(runs)</w:p>"
    }

    private func renderBlockquote(children: [[String: Any]]) -> String {
        var out = ""
        for child in children {
            let type = (child["type"] as? String) ?? ""
            if type == "paragraph" {
                let inline = (child["content"] as? [[String: Any]]) ?? []
                out.append(renderParagraph(children: inline, listContext: nil, inQuote: true, inTableCell: false))
            } else {
                out.append(renderBlockNode(child, listContext: nil))
            }
        }
        return out
    }

    private func renderCodeBlock(children: [[String: Any]]) -> String {
        let rawText = children.compactMap { $0["text"] as? String }.joined()
        let lines = rawText.split(separator: "\n", omittingEmptySubsequences: false).map(String.init)
        var runs = ""
        let rPr = """
        <w:rPr>
          <w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:eastAsia="宋体" w:cs="Consolas"/>
          <w:sz w:val="20"/><w:szCs w:val="20"/>
          <w:color w:val="24292F"/>
        </w:rPr>
        """
        for (i, line) in lines.enumerated() {
            if i > 0 {
                runs.append("<w:r>\(rPr)<w:br/></w:r>")
            }
            if !line.isEmpty {
                runs.append("<w:r>\(rPr)<w:t xml:space=\"preserve\">\(escapeXML(line))</w:t></w:r>")
            }
        }
        return """
        <w:p>
          <w:pPr>
            <w:pStyle w:val="CodeBlock"/>
            <w:spacing w:before="80" w:after="80" w:line="280" w:lineRule="auto"/>
            <w:ind w:left="120" w:right="120" w:firstLine="0" w:firstLineChars="0"/>
          </w:pPr>
          \(runs)
        </w:p>
        """
    }

    private func renderTable(rows: [[String: Any]]) -> String {
        guard !rows.isEmpty else { return "" }

        // Determine max column count across all rows
        var colCount = 1
        for row in rows {
            let cells = (row["content"] as? [[String: Any]]) ?? []
            var count = 0
            for cell in cells {
                let attrs = (cell["attrs"] as? [String: Any]) ?? [:]
                let colspan = (attrs["colspan"] as? Int) ?? 1
                count += max(1, colspan)
            }
            colCount = max(colCount, count)
        }

        // Compute smart content-proportional column weights (respecting user colwidth if set)
        var explicitWidths = Array<Double?>(repeating: nil, count: colCount)
        var textWeights = Array<Double>(repeating: 4.0, count: colCount)
        for row in rows {
            let cells = (row["content"] as? [[String: Any]]) ?? []
            var colIdx = 0
            for cell in cells {
                let attrs = (cell["attrs"] as? [String: Any]) ?? [:]
                let colspan = max(1, (attrs["colspan"] as? Int) ?? 1)
                if let cw = attrs["colwidth"] as? [Any] {
                    for (j, wVal) in cw.enumerated() where colIdx + j < colCount {
                        if let n = wVal as? Double, n > 0 { explicitWidths[colIdx + j] = n }
                        else if let n = wVal as? Int, n > 0 { explicitWidths[colIdx + j] = Double(n) }
                    }
                }
                if colspan == 1 && colIdx < colCount {
                    let plain = extractPlainText(from: cell)
                    let visualLen = visualTextWeight(plain)
                    textWeights[colIdx] = max(textWeights[colIdx], min(visualLen, 42.0))
                }
                colIdx += colspan
            }
        }

        let rawWeights: [Double]
        if explicitWidths.allSatisfy({ $0 != nil }) {
            rawWeights = explicitWidths.map { max(48.0, $0 ?? 100.0) }
        } else {
            rawWeights = textWeights.map { sqrt(max(4.0, $0)) }
        }
        let weightSum = max(0.001, rawWeights.reduce(0, +))
        let minPct = max(450, min(900, 5000 / max(colCount * 2, 1)))
        var colPcts = rawWeights.map { max(minPct, Int((($0 / weightSum) * 5000.0).rounded())) }
        let pctTotal = colPcts.reduce(0, +)
        if pctTotal != 5000, !colPcts.isEmpty {
            let scale = 5000.0 / Double(pctTotal)
            colPcts = colPcts.map { max(350, Int((Double($0) * scale).rounded())) }
            let diff = 5000 - colPcts.reduce(0, +)
            if let widest = colPcts.indices.max(by: { colPcts[$0] < colPcts[$1] }) {
                colPcts[widest] += diff
            }
        }
        let colTwips = colPcts.map { max(600, Int((Double($0) / 5000.0 * Double(pageContentWidthTwips)).rounded())) }
        let gridCols = colTwips.map { "<w:gridCol w:w=\"\($0)\"/>" }.joined()

        var rowsXML = ""
        for (rowIdx, row) in rows.enumerated() {
            let cells = (row["content"] as? [[String: Any]]) ?? []
            let isHeaderRow = !cells.isEmpty && cells.allSatisfy { ($0["type"] as? String) == "tableHeader" }
            let trPr = isHeaderRow
                ? "<w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>"
                : "<w:trPr><w:cantSplit/></w:trPr>"

            var cellsXML = ""
            var colCursor = 0
            for cell in cells {
                let isHeaderCell = (cell["type"] as? String) == "tableHeader" || (rowIdx == 0 && isHeaderRow)
                let attrs = (cell["attrs"] as? [String: Any]) ?? [:]
                let colspan = max(1, (attrs["colspan"] as? Int) ?? 1)
                let cellAlign = attrs["align"] as? String
                var cellPct = 0
                for j in 0..<colspan {
                    let idx = min(colCursor + j, colPcts.count - 1)
                    cellPct += colPcts[idx]
                }
                colCursor += colspan
                let gridSpanXML = colspan > 1 ? "<w:gridSpan w:val=\"\(colspan)\"/>" : ""
                let shdXML = isHeaderCell ? "<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"F2F4F7\"/>" : ""

                let cellChildren = (cell["content"] as? [[String: Any]]) ?? []
                var cellBody = ""
                for blk in cellChildren {
                    let bType = (blk["type"] as? String) ?? ""
                    if bType == "paragraph" {
                        let inline = (blk["content"] as? [[String: Any]]) ?? []
                        cellBody.append(renderParagraph(children: inline, listContext: nil, inQuote: false, inTableCell: true, isHeaderCell: isHeaderCell, cellAlign: cellAlign))
                    } else {
                        cellBody.append(renderBlockNode(blk, listContext: nil))
                    }
                }
                if cellBody.isEmpty {
                    cellBody = "<w:p><w:pPr><w:spacing w:before=\"0\" w:after=\"0\" w:line=\"300\" w:lineRule=\"auto\"/><w:ind w:firstLine=\"0\" w:firstLineChars=\"0\"/></w:pPr></w:p>"
                }

                cellsXML.append("""
                <w:tc>
                  <w:tcPr>
                    <w:tcW w:w="\(cellPct)" w:type="pct"/>
                    \(gridSpanXML)
                    \(shdXML)
                    <w:vAlign w:val="center"/>
                  </w:tcPr>
                  \(cellBody)
                </w:tc>
                """)
            }
            rowsXML.append("<w:tr>\(trPr)\(cellsXML)</w:tr>")
        }

        return """
        <w:tbl>
          <w:tblPr>
            <w:tblW w:w="5000" w:type="pct"/>
            <w:tblLayout w:type="fixed"/>
            <w:tblBorders>
              <w:top w:val="single" w:sz="6" w:space="0" w:color="8C8C8C"/>
              <w:bottom w:val="single" w:sz="6" w:space="0" w:color="8C8C8C"/>
              <w:left w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>
              <w:right w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>
              <w:insideH w:val="single" w:sz="4" w:space="0" w:color="D0D0D0"/>
              <w:insideV w:val="single" w:sz="4" w:space="0" w:color="D0D0D0"/>
            </w:tblBorders>
            <w:tblCellMar>
              <w:top w:w="80" w:type="dxa"/>
              <w:bottom w:w="80" w:type="dxa"/>
              <w:left w:w="120" w:type="dxa"/>
              <w:right w:w="120" w:type="dxa"/>
            </w:tblCellMar>
          </w:tblPr>
          <w:tblGrid>\(gridCols)</w:tblGrid>
          \(rowsXML)
        </w:tbl>
        """
    }

    // MARK: - Inline Node Rendering

    private func extractPlainText(from node: [String: Any]) -> String {
        if let text = node["text"] as? String { return text }
        if (node["type"] as? String) == "inlineMath" {
            let attrs = (node["attrs"] as? [String: Any]) ?? [:]
            return (attrs["latex"] as? String) ?? "math"
        }
        let children = (node["content"] as? [[String: Any]]) ?? []
        return children.map { extractPlainText(from: $0) }.joined(separator: " ")
    }

    private func visualTextWeight(_ text: String) -> Double {
        var score = 0.0
        for scalar in text.unicodeScalars {
            // CJK characters occupy ~1.8x ASCII width
            if (0x4E00...0x9FFF).contains(scalar.value) || (0x3000...0x303F).contains(scalar.value) || (0xFF00...0xFFEF).contains(scalar.value) {
                score += 1.75
            } else {
                score += 1.0
            }
        }
        return max(4.0, score)
    }

    private func renderInlineNodes(_ nodes: [[String: Any]], forceBold: Bool = false, defaultColorHex: String? = nil) -> String {
        var out = ""
        for node in nodes {
            guard let type = node["type"] as? String else { continue }
            switch type {
            case "text":
                let text = (node["text"] as? String) ?? ""
                let marks = (node["marks"] as? [[String: Any]]) ?? []
                out.append(renderMarkedText(text, marks: marks, forceBold: forceBold, defaultColorHex: defaultColorHex))

            case "hardBreak":
                out.append("<w:r><w:br/></w:r>")

            case "inlineMath":
                let attrs = (node["attrs"] as? [String: Any]) ?? [:]
                let latex = (attrs["latex"] as? String) ?? ""
                out.append(LatexToOmml.convert(latex, displayMode: false))

            case "image":
                let attrs = (node["attrs"] as? [String: Any]) ?? [:]
                if let drawing = buildImageDrawingRun(attrs: attrs, maxWidthEmu: maxImageWidthEmu) {
                    out.append(drawing)
                }

            default:
                break
            }
        }
        return out
    }

    private func renderMarkedText(_ text: String, marks: [[String: Any]], forceBold: Bool, defaultColorHex: String?) -> String {
        var bold = forceBold
        var italic = false
        var underline = false
        var strike = false
        var code = false
        var colorHex: String? = defaultColorHex
        var bgHex: String? = nil
        var linkHref: String? = nil

        for mark in marks {
            guard let mType = mark["type"] as? String else { continue }
            let attrs = (mark["attrs"] as? [String: Any]) ?? [:]
            switch mType {
            case "bold": bold = true
            case "italic": italic = true
            case "underline": underline = true
            case "strike": strike = true
            case "code": code = true
            case "textColor":
                if !options.stripColors, let raw = attrs["color"] as? String, let hex = parseColorToHex(raw) {
                    colorHex = hex
                }
            case "textHighlight":
                if !options.stripColors, let raw = attrs["color"] as? String, let hex = parseHighlightToHex(raw) {
                    bgHex = hex
                }
            case "link":
                if let href = attrs["href"] as? String, !href.isEmpty {
                    linkHref = href
                }
            default:
                break
            }
        }

        if let href = linkHref {
            let relId = allocRelId()
            relationships.append(Relationship(
                id: relId,
                type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink",
                target: href,
                targetMode: "External"
            ))
            let run = makeTextRun(
                text,
                bold: bold,
                italic: italic,
                underline: true,
                strike: strike,
                code: code,
                colorHex: options.stripColors ? nil : (colorHex ?? "0563C1"),
                bgHex: bgHex
            )
            return "<w:hyperlink r:id=\"\(relId)\">\(run)</w:hyperlink>"
        }

        return makeTextRun(
            text,
            bold: bold,
            italic: italic,
            underline: underline,
            strike: strike,
            code: code,
            colorHex: colorHex,
            bgHex: bgHex
        )
    }

    private func makeTextRun(
        _ text: String,
        bold: Bool,
        italic: Bool,
        underline: Bool,
        strike: Bool,
        code: Bool,
        colorHex: String?,
        bgHex: String?
    ) -> String {
        guard !text.isEmpty else { return "" }
        var props = ""
        if code {
            props.append("<w:rFonts w:ascii=\"Consolas\" w:hAnsi=\"Consolas\" w:eastAsia=\"宋体\" w:cs=\"Consolas\"/>")
            props.append("<w:sz w:val=\"21\"/><w:szCs w:val=\"21\"/>")
            props.append("<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"F3F4F6\"/>")
        }
        if bold { props.append("<w:b/><w:bCs/>") }
        if italic { props.append("<w:i/><w:iCs/>") }
        if underline { props.append("<w:u w:val=\"single\"/>") }
        if strike { props.append("<w:strike/>") }
        if let hex = colorHex { props.append("<w:color w:val=\"\(hex)\"/>") }
        if let fill = bgHex, !code {
            props.append("<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"\(fill)\"/>")
        }

        let rPr = props.isEmpty ? "" : "<w:rPr>\(props)</w:rPr>"
        return "<w:r>\(rPr)<w:t xml:space=\"preserve\">\(escapeXML(text))</w:t></w:r>"
    }

    // MARK: - Image Resolution & DrawingML

    private func renderImageParagraph(attrs: [String: Any], inTableCell: Bool = false) -> String {
        let maxW = inTableCell ? (maxImageWidthEmu / 2) : maxImageWidthEmu
        guard let drawingRun = buildImageDrawingRun(attrs: attrs, maxWidthEmu: maxW) else {
            return ""
        }
        return """
        <w:p>
          <w:pPr>
            <w:spacing w:before="80" w:after="80" w:line="240" w:lineRule="auto"/>
            <w:ind w:firstLine="0" w:firstLineChars="0"/>
            <w:jc w:val="center"/>
          </w:pPr>
          \(drawingRun)
        </w:p>
        """
    }

    private func buildImageDrawingRun(attrs: [String: Any], maxWidthEmu: Int64) -> String? {
        guard let rawSrc = attrs["src"] as? String, !rawSrc.isEmpty,
              let resolved = loadImageData(rawSrc: rawSrc) else {
            return nil
        }

        let (pixelW, pixelH) = imagePixelSize(data: resolved.data) ?? (600, 400)
        let aspect = Double(max(1, pixelH)) / Double(max(1, pixelW))

        // Respect user-dragged width attribute (CSS px -> EMU: 9525 EMU/px), capped to page width
        let requestedPx: Double? = {
            if let num = attrs["width"] as? NSNumber { return num.doubleValue }
            if let s = attrs["width"] as? String, let d = Double(s) { return d }
            return nil
        }()

        var cx: Int64
        if let reqPx = requestedPx, reqPx > 10 {
            cx = Int64(reqPx * 9525.0)
        } else {
            cx = Int64(Double(pixelW) * 9525.0)
        }
        cx = min(cx, maxWidthEmu)
        var cy = Int64(Double(cx) * aspect)
        if cy > maxImageHeightEmu {
            cy = maxImageHeightEmu
            cx = Int64(Double(cy) / max(0.01, aspect))
        }
        cx = max(cx, 190_500) // min 20px
        cy = max(cy, 190_500)

        let mediaIdx = mediaItems.count + 1
        let fileName = "image\(mediaIdx).\(resolved.ext)"
        mediaItems.append(MediaItem(fileName: fileName, ext: resolved.ext, data: resolved.data))

        let relId = allocRelId()
        relationships.append(Relationship(
            id: relId,
            type: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image",
            target: "media/\(fileName)",
            targetMode: nil
        ))

        let docPrId = allocDocPrId()
        let alt = escapeXML((attrs["alt"] as? String) ?? "image\(mediaIdx)")

        return """
        <w:r>
          <w:drawing>
            <wp:inline distT="0" distB="0" distL="0" distR="0">
              <wp:extent cx="\(cx)" cy="\(cy)"/>
              <wp:effectExtent l="0" t="0" r="0" b="0"/>
              <wp:docPr id="\(docPrId)" name="\(alt)"/>
              <wp:cNvGraphicFramePr>
                <a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/>
              </wp:cNvGraphicFramePr>
              <a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
                <a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">
                  <pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">
                    <pic:nvPicPr>
                      <pic:cNvPr id="\(docPrId)" name="\(fileName)"/>
                      <pic:cNvPicPr/>
                    </pic:nvPicPr>
                    <pic:blipFill>
                      <a:blip r:embed="\(relId)"/>
                      <a:stretch><a:fillRect/></a:stretch>
                    </pic:blipFill>
                    <pic:spPr>
                      <a:xfrm><a:off x="0" y="0"/><a:ext cx="\(cx)" cy="\(cy)"/></a:xfrm>
                      <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
                    </pic:spPr>
                  </pic:pic>
                </a:graphicData>
              </a:graphic>
            </wp:inline>
          </w:drawing>
        </w:r>
        """
    }

    private func loadImageData(rawSrc: String) -> (data: Data, ext: String)? {
        // 1. Base64 data URL
        if rawSrc.lowercased().hasPrefix("data:image/") {
            guard let commaIdx = rawSrc.firstIndex(of: ",") else { return nil }
            let header = String(rawSrc[..<commaIdx]).lowercased()
            let b64 = String(rawSrc[rawSrc.index(after: commaIdx)...])
            guard let data = Data(base64Encoded: b64, options: .ignoreUnknownCharacters) else { return nil }
            let ext: String
            if header.contains("jpeg") || header.contains("jpg") { ext = "jpg" }
            else if header.contains("gif") { ext = "gif" }
            else if header.contains("webp") { ext = "webp" }
            else { ext = "png" }
            return normalizeImageForWord(data: data, ext: ext)
        }

        // 2. remoteimg://file?host=<id>&path=<encodedPath>
        if rawSrc.hasPrefix("remoteimg://"),
           let comps = URLComponents(string: rawSrc),
           let hostId = comps.queryItems?.first(where: { $0.name == "host" })?.value,
           let p = comps.queryItems?.first(where: { $0.name == "path" })?.value,
           let fetched = SSHManager.shared.fetchRemoteImageData(hostId: hostId, remotePath: p) {
            return normalizeImageForWord(data: fetched.data, ext: fetched.ext)
        }

        // 3. Relative path inside a remote SSH document
        if let remoteHost = options.remoteHostId, !remoteHost.isEmpty,
           !rawSrc.hasPrefix("localimg://"), !rawSrc.hasPrefix("file://"),
           !rawSrc.lowercased().hasPrefix("http://"), !rawSrc.lowercased().hasPrefix("https://") {
            let decoded = rawSrc.removingPercentEncoding ?? rawSrc
            let remotePath: String
            if decoded.hasPrefix("/") {
                remotePath = decoded
            } else if let dir = baseDir, !dir.isEmpty {
                remotePath = URL(fileURLWithPath: dir).appendingPathComponent(decoded).standardizedFileURL.path
            } else {
                return nil
            }
            if let fetched = SSHManager.shared.fetchRemoteImageData(hostId: remoteHost, remotePath: remotePath) {
                return normalizeImageForWord(data: fetched.data, ext: fetched.ext)
            }
            return nil
        }

        // 4. localimg://file?path=...
        var filePath = rawSrc
        if rawSrc.hasPrefix("localimg://"),
           let comps = URLComponents(string: rawSrc),
           let p = comps.queryItems?.first(where: { $0.name == "path" })?.value {
            filePath = p
        } else if rawSrc.hasPrefix("file://"), let u = URL(string: rawSrc) {
            filePath = u.path
        } else {
            filePath = rawSrc.removingPercentEncoding ?? rawSrc
            if !filePath.hasPrefix("/") {
                guard let dir = baseDir, !dir.isEmpty else { return nil }
                filePath = URL(fileURLWithPath: dir).appendingPathComponent(filePath).standardizedFileURL.path
            }
        }

        let url = URL(fileURLWithPath: filePath)
        guard let data = try? Data(contentsOf: url) else { return nil }
        let ext = url.pathExtension.lowercased()
        let safeExt = ["png", "jpg", "jpeg", "gif", "webp", "bmp"].contains(ext) ? (ext == "jpeg" ? "jpg" : ext) : "png"
        return normalizeImageForWord(data: data, ext: safeExt)
    }

    /// Word/WPS support PNG/JPG/GIF universally; convert WebP to PNG so older Word versions also render cleanly.
    private func normalizeImageForWord(data: Data, ext: String) -> (data: Data, ext: String) {
        if ext == "webp",
           let img = NSImage(data: data),
           let tiff = img.tiffRepresentation,
           let rep = NSBitmapImageRep(data: tiff),
           let png = rep.representation(using: .png, properties: [:]) {
            return (png, "png")
        }
        return (data, ext)
    }

    private func imagePixelSize(data: Data) -> (Int, Int)? {
        guard let src = CGImageSourceCreateWithData(data as CFData, nil),
              let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any],
              let w = props[kCGImagePropertyPixelWidth] as? Int,
              let h = props[kCGImagePropertyPixelHeight] as? Int,
              w > 0, h > 0 else {
            return nil
        }
        return (w, h)
    }

    // MARK: - Color Helpers

    private func parseColorToHex(_ raw: String) -> String? {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if s.hasPrefix("#") {
            let hex = String(s.dropFirst())
            if hex.count == 6, hex.allSatisfy({ $0.isHexDigit }) { return hex.uppercased() }
            if hex.count == 3, hex.allSatisfy({ $0.isHexDigit }) {
                return hex.map { "\($0)\($0)" }.joined().uppercased()
            }
        }
        if let nums = extractRgbNumbers(s), nums.count >= 3 {
            return String(format: "%02X%02X%02X", clampByte(nums[0]), clampByte(nums[1]), clampByte(nums[2]))
        }
        return nil
    }

    /// Blends semi-transparent rgba(...) highlight onto pure white paper (#FFFFFF) for clean Word shading.
    private func parseHighlightToHex(_ raw: String) -> String? {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if s.hasPrefix("#") { return parseColorToHex(s) }
        if let nums = extractRgbNumbers(s), nums.count >= 3 {
            let a = nums.count >= 4 ? min(max(nums[3], 0.0), 1.0) : 1.0
            let r = nums[0] * a + 255.0 * (1.0 - a)
            let g = nums[1] * a + 255.0 * (1.0 - a)
            let b = nums[2] * a + 255.0 * (1.0 - a)
            return String(format: "%02X%02X%02X", clampByte(r), clampByte(g), clampByte(b))
        }
        return "FFF3BF"
    }

    private func extractRgbNumbers(_ s: String) -> [Double]? {
        guard let l = s.firstIndex(of: "("), let r = s.lastIndex(of: ")"), l < r else { return nil }
        let inner = s[s.index(after: l)..<r]
        let parts = inner.split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespaces)) }
        return parts.isEmpty ? nil : parts
    }

    private func clampByte(_ v: Double) -> Int {
        min(255, max(0, Int(v.rounded())))
    }

    private func escapeXML(_ text: String) -> String {
        LatexToOmml.escapeXML(text)
    }

    // MARK: - OOXML Part Builders

    private func buildDocumentXML(bodyXML: String) -> String {
        """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
                    xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
                    xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
                    xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
          <w:body>
            \(bodyXML)
            <w:sectPr>
              <w:pgSz w:w="11906" w:h="16838"/>
              <w:pgMar w:top="1440" w:right="1800" w:bottom="1440" w:left="1800" w:header="851" w:footer="992" w:gutter="0"/>
            </w:sectPr>
          </w:body>
        </w:document>
        """
    }

    private func buildStylesXML() -> String {
        let headingSpecs: [(Int, Int, Int, Int)] = [
            // (level, halfPtSize, beforeTwips, afterTwips)
            (1, 32, 200, 100), // 三号 16pt
            (2, 28, 160, 80),  // 四号 14pt
            (3, 24, 140, 60),  // 小四 12pt
            (4, 24, 120, 60),
            (5, 24, 120, 60),
            (6, 24, 120, 60),
        ]
        var headingsXML = ""
        for (lvl, sz, before, after) in headingSpecs {
            headingsXML.append("""
              <w:style w:type="paragraph" w:styleId="Heading\(lvl)">
                <w:name w:val="heading \(lvl)"/>
                <w:basedOn w:val="Normal"/>
                <w:next w:val="Normal"/>
                <w:qFormat/>
                <w:pPr>
                  <w:keepNext/>
                  <w:keepLines/>
                  <w:spacing w:before="\(before)" w:after="\(after)" w:line="360" w:lineRule="auto"/>
                  <w:ind w:firstLine="0" w:firstLineChars="0"/>
                  <w:outlineLvl w:val="\(lvl - 1)"/>
                </w:pPr>
                <w:rPr>
                  <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="宋体" w:cs="Times New Roman"/>
                  <w:b/><w:bCs/>
                  <w:color w:val="111111"/>
                  <w:sz w:val="\(sz)"/><w:szCs w:val="\(sz)"/>
                </w:rPr>
              </w:style>
            """)
        }

        return """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
          <w:docDefaults>
            <w:rPrDefault>
              <w:rPr>
                <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="宋体" w:cs="Times New Roman"/>
                <w:color w:val="1A1A1A"/>
                <w:sz w:val="24"/><w:szCs w:val="24"/>
                <w:lang w:val="en-US" w:eastAsia="zh-CN"/>
              </w:rPr>
            </w:rPrDefault>
            <w:pPrDefault>
              <w:pPr>
                <w:spacing w:before="0" w:after="0" w:line="360" w:lineRule="auto"/>
              </w:pPr>
            </w:pPrDefault>
          </w:docDefaults>
          <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
            <w:name w:val="Normal"/>
            <w:qFormat/>
            <w:pPr>
              <w:spacing w:before="0" w:after="0" w:line="360" w:lineRule="auto"/>
              <w:jc w:val="both"/>
            </w:pPr>
          </w:style>
          <w:style w:type="paragraph" w:styleId="ListParagraph">
            <w:name w:val="List Paragraph"/>
            <w:basedOn w:val="Normal"/>
            <w:qFormat/>
            <w:pPr>
              <w:spacing w:before="0" w:after="0" w:line="360" w:lineRule="auto"/>
              <w:ind w:firstLine="0" w:firstLineChars="0"/>
            </w:pPr>
          </w:style>
          \(headingsXML)
          <w:style w:type="paragraph" w:styleId="Quote">
            <w:name w:val="Quote"/>
            <w:basedOn w:val="Normal"/>
            <w:pPr>
              <w:pBdr><w:left w:val="single" w:sz="18" w:space="12" w:color="B4B8C0"/></w:pBdr>
              <w:spacing w:before="0" w:after="0" w:line="360" w:lineRule="auto"/>
              <w:ind w:left="360" w:firstLine="0" w:firstLineChars="0"/>
            </w:pPr>
            <w:rPr>
              <w:color w:val="555555"/>
            </w:rPr>
          </w:style>
          <w:style w:type="paragraph" w:styleId="CodeBlock">
            <w:name w:val="Code Block"/>
            <w:basedOn w:val="Normal"/>
            <w:pPr>
              <w:pBdr>
                <w:top w:val="single" w:sz="4" w:space="6" w:color="E1E4E8"/>
                <w:bottom w:val="single" w:sz="4" w:space="6" w:color="E1E4E8"/>
                <w:left w:val="single" w:sz="4" w:space="8" w:color="E1E4E8"/>
                <w:right w:val="single" w:sz="4" w:space="8" w:color="E1E4E8"/>
              </w:pBdr>
              <w:shd w:val="clear" w:color="auto" w:fill="F6F8FA"/>
              <w:jc w:val="left"/>
            </w:pPr>
          </w:style>
        </w:styles>
        """
    }

    private func buildNumberingXML() -> String {
        // Use WPS / Chinese Word standard large solid round bullet (Wingdings &#xF06C;) for primary levels
        // and solid square (Wingdings &#xF06E;) for secondary levels.
        var bulletLevels = ""
        for lvl in 0..<9 {
            let left = 420 * (lvl + 1)
            let isSquare = (lvl % 2 == 1)
            let glyph = isSquare ? "&#xF06E;" : "&#xF06C;"
            bulletLevels.append("""
              <w:lvl w:ilvl="\(lvl)">
                <w:start w:val="1"/>
                <w:numFmt w:val="bullet"/>
                <w:lvlText w:val="\(glyph)"/>
                <w:lvlJc w:val="left"/>
                <w:pPr><w:ind w:left="\(left)" w:hanging="420"/></w:pPr>
                <w:rPr><w:rFonts w:ascii="Wingdings" w:hAnsi="Wingdings" w:hint="default"/></w:rPr>
              </w:lvl>
            """)
        }

        let orderedSpecs: [(String, String)] = [
            ("decimal", "%1."),
            ("lowerLetter", "%2."),
            ("lowerRoman", "%3."),
            ("decimal", "(%4)"),
            ("lowerLetter", "(%5)"),
            ("lowerRoman", "(%6)"),
            ("decimal", "%7."),
            ("lowerLetter", "%8."),
            ("lowerRoman", "%9."),
        ]
        var orderedLevels = ""
        for lvl in 0..<9 {
            let left = 420 * (lvl + 1)
            let (fmt, text) = orderedSpecs[lvl]
            orderedLevels.append("""
              <w:lvl w:ilvl="\(lvl)">
                <w:start w:val="1"/>
                <w:numFmt w:val="\(fmt)"/>
                <w:lvlText w:val="\(text)"/>
                <w:lvlJc w:val="left"/>
                <w:pPr><w:ind w:left="\(left)" w:hanging="300"/></w:pPr>
                <w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:eastAsia="宋体"/></w:rPr>
              </w:lvl>
            """)
        }

        var numInstances = """
          <w:num w:numId="1">
            <w:abstractNumId w:val="0"/>
          </w:num>
        """
        for numId in orderedNumIds {
            numInstances.append("""
              <w:num w:numId="\(numId)">
                <w:abstractNumId w:val="1"/>
                <w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride>
              </w:num>
            """)
        }

        return """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
          <w:abstractNum w:abstractNumId="0">
            <w:multiLevelType w:val="hybridMultilevel"/>
            \(bulletLevels)
          </w:abstractNum>
          <w:abstractNum w:abstractNumId="1">
            <w:multiLevelType w:val="hybridMultilevel"/>
            \(orderedLevels)
          </w:abstractNum>
          \(numInstances)
        </w:numbering>
        """
    }

    private func buildDocumentRelsXML() -> String {
        var rels = ""
        for rel in relationships {
            let modeAttr = rel.targetMode.map { " TargetMode=\"\($0)\"" } ?? ""
            rels.append("  <Relationship Id=\"\(rel.id)\" Type=\"\(rel.type)\" Target=\"\(escapeXML(rel.target))\"\(modeAttr)/>\n")
        }
        return """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        \(rels)</Relationships>
        """
    }

    private func buildContentTypesXML() -> String {
        var extraExts = Set<String>()
        for m in mediaItems { extraExts.insert(m.ext) }
        let mimeMap: [String: String] = [
            "png": "image/png",
            "jpg": "image/jpeg",
            "jpeg": "image/jpeg",
            "gif": "image/gif",
            "bmp": "image/bmp",
            "webp": "image/webp",
        ]
        var mediaDefaults = ""
        for ext in extraExts.sorted() {
            if let mime = mimeMap[ext] {
                mediaDefaults.append("  <Default Extension=\"\(ext)\" ContentType=\"\(mime)\"/>\n")
            }
        }
        return """
        <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
        <Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
          <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
          <Default Extension="xml" ContentType="application/xml"/>
        \(mediaDefaults)  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
          <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
          <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
        </Types>
        """
    }

    private static let rootRelsXML = """
    <?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
      <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
    </Relationships>
    """
}
