import Foundation

/// Converts common academic LaTeX math into native Word Office Math Markup Language (OMML).
/// Produces real editable equations in Microsoft Word and WPS Office.
enum LatexToOmml {
    static func convert(_ rawLatex: String, displayMode: Bool) -> String {
        let trimmed = rawLatex.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "" }
        var parser = Parser(trimmed)
        let inner = parser.parseSequence(stopAt: nil)
        let oMath = "<m:oMath>\(inner)</m:oMath>"
        if displayMode {
            return "<m:oMathPara>\(oMath)</m:oMathPara>"
        }
        return oMath
    }

    static func escapeXML(_ text: String) -> String {
        var out = ""
        out.reserveCapacity(text.count)
        for ch in text {
            switch ch {
            case "&": out.append("&amp;")
            case "<": out.append("&lt;")
            case ">": out.append("&gt;")
            case "\"": out.append("&quot;")
            case "'": out.append("&apos;")
            default: out.append(ch)
            }
        }
        return out
    }

    private static func mathRun(_ text: String, style: String? = nil) -> String {
        guard !text.isEmpty else { return "" }
        let mPr: String
        if let s = style {
            mPr = "<m:rPr><m:sty m:val=\"\(s)\"/></m:rPr>"
        } else {
            mPr = ""
        }
        let rPr = "<w:rPr><w:rFonts w:ascii=\"Cambria Math\" w:hAnsi=\"Cambria Math\" w:eastAsia=\"宋体\" w:cs=\"Cambria Math\"/></w:rPr>"
        return "<m:r>\(mPr)\(rPr)<m:t xml:space=\"preserve\">\(escapeXML(text))</m:t></m:r>"
    }

    private static let symbolMap: [String: String] = [
        // Greek lowercase
        "alpha": "α", "beta": "β", "gamma": "γ", "delta": "δ", "epsilon": "ϵ", "varepsilon": "ε",
        "zeta": "ζ", "eta": "η", "theta": "θ", "vartheta": "ϑ", "iota": "ι", "kappa": "κ",
        "lambda": "λ", "mu": "μ", "nu": "ν", "xi": "ξ", "pi": "π", "varpi": "ϖ",
        "rho": "ρ", "varrho": "ϱ", "sigma": "σ", "varsigma": "ς", "tau": "τ", "upsilon": "υ",
        "phi": "ϕ", "varphi": "φ", "chi": "χ", "psi": "ψ", "omega": "ω",
        // Greek uppercase
        "Gamma": "Γ", "Delta": "Δ", "Theta": "Θ", "Lambda": "Λ", "Xi": "Ξ", "Pi": "Π",
        "Sigma": "Σ", "Upsilon": "Υ", "Phi": "Φ", "Psi": "Ψ", "Omega": "Ω",
        // Relations & logic & sets
        "in": "∈", "notin": "∉", "ni": "∋", "subset": "⊂", "subseteq": "⊆", "supset": "⊃", "supseteq": "⊇",
        "cup": "∪", "cap": "∩", "emptyset": "∅", "varnothing": "∅", "setminus": "∖",
        "forall": "∀", "exists": "∃", "nexists": "∄", "neg": "¬", "lnot": "¬", "land": "∧", "lor": "∨",
        "le": "≤", "leq": "≤", "ge": "≥", "geq": "≥", "ne": "≠", "neq": "≠",
        "approx": "≈", "equiv": "≡", "sim": "∼", "simeq": "≃", "cong": "≅", "propto": "∝",
        "ll": "≪", "gg": "≫", "prec": "≺", "succ": "≻", "preceq": "⪯", "succeq": "⪰",
        "mid": "∣", "parallel": "∥", "perp": "⊥", "models": "⊨", "vdash": "⊢",
        // Operators
        "times": "×", "div": "÷", "pm": "±", "mp": "∓", "cdot": "·", "ast": "∗", "star": "⋆",
        "circ": "∘", "bullet": "•", "oplus": "⊕", "otimes": "⊗", "odot": "⊙",
        "infty": "∞", "partial": "∂", "nabla": "∇", "hbar": "ℏ", "ell": "ℓ", "Re": "ℜ", "Im": "ℑ",
        // Dots & arrows
        "dots": "…", "ldots": "…", "cdots": "⋯", "vdots": "⋮", "ddots": "⋱",
        "to": "→", "rightarrow": "→", "leftarrow": "←", "leftrightarrow": "↔",
        "Rightarrow": "⇒", "Leftarrow": "⇐", "Leftrightarrow": "⇔", "iff": "⇔", "implies": "⇒",
        "mapsto": "↦", "uparrow": "↑", "downarrow": "↓",
        // Braces & spaces
        "{": "{", "}": "}", "|": "‖", "%": "%", "&": "&", "#": "#", "_": "_", "$": "$",
        ",": " ", ";": " ", ":": " ", "!": "", "quad": "  ", "qquad": "    ",
    ]

    private static let operatorWords: Set<String> = [
        "log", "ln", "exp", "sin", "cos", "tan", "cot", "sec", "csc",
        "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh",
        "max", "min", "sup", "inf", "arg", "argmin", "argmax", "lim", "det", "dim", "ker", "Pr", "gcd", "mod",
    ]

    private static let naryMap: [String: String] = [
        "sum": "∑",
        "prod": "∏",
        "coprod": "∐",
        "int": "∫",
        "iint": "∬",
        "iiint": "∭",
        "oint": "∮",
        "bigcup": "⋃",
        "bigcap": "⋂",
        "bigoplus": "⨁",
        "bigotimes": "⨂",
    ]

    private static let mathcalMap: [Character: String] = [
        "A": "𝒜", "B": "ℬ", "C": "𝒞", "D": "𝒟", "E": "ℰ", "F": "ℱ", "G": "𝒢",
        "H": "ℋ", "I": "ℐ", "J": "𝒥", "K": "𝒦", "L": "ℒ", "M": "ℳ", "N": "𝒩",
        "O": "𝒪", "P": "𝒫", "Q": "𝒬", "R": "ℛ", "S": "𝒮", "T": "𝒯", "U": "𝒰",
        "V": "𝒱", "W": "𝒲", "X": "𝒳", "Y": "𝒴", "Z": "𝒵",
    ]

    private static let mathbbMap: [Character: String] = [
        "C": "ℂ", "E": "𝔼", "H": "ℍ", "N": "ℕ", "P": "ℙ", "Q": "ℚ", "R": "ℝ", "Z": "ℤ",
    ]

    private struct Parser {
        let chars: [Character]
        var idx = 0

        init(_ s: String) {
            self.chars = Array(s)
        }

        var isAtEnd: Bool { idx >= chars.count }

        func peek(_ offset: Int = 0) -> Character? {
            let p = idx + offset
            return p < chars.count ? chars[p] : nil
        }

        mutating func skipSpaces() {
            while let c = peek(), c == " " || c == "\t" || c == "\n" || c == "\r" {
                idx += 1
            }
        }

        mutating func readCommandName() -> String {
            // Assumes current char is '\'
            idx += 1
            guard let first = peek() else { return "" }
            if !first.isLetter {
                idx += 1
                return String(first)
            }
            var name = ""
            while let c = peek(), c.isLetter {
                name.append(c)
                idx += 1
            }
            return name
        }

        mutating func readBalancedGroup() -> String {
            skipSpaces()
            guard peek() == "{" else {
                if let c = peek() {
                    if c == "\\" {
                        let cmd = readCommandName()
                        return "\\" + cmd
                    }
                    idx += 1
                    return String(c)
                }
                return ""
            }
            idx += 1 // consume '{'
            var depth = 1
            var out = ""
            while !isAtEnd && depth > 0 {
                let c = chars[idx]
                idx += 1
                if c == "\\" && !isAtEnd {
                    out.append(c)
                    out.append(chars[idx])
                    idx += 1
                    continue
                }
                if c == "{" {
                    depth += 1
                    out.append(c)
                } else if c == "}" {
                    depth -= 1
                    if depth > 0 { out.append(c) }
                } else {
                    out.append(c)
                }
            }
            return out
        }

        mutating func parseArgOmml() -> String {
            skipSpaces()
            guard !isAtEnd else { return "" }
            if peek() == "{" {
                let group = readBalancedGroup()
                var sub = Parser(group)
                return sub.parseSequence(stopAt: nil)
            }
            return parseAtom()
        }

        mutating func parseSequence(stopAt: String?) -> String {
            var out = ""
            while !isAtEnd {
                skipSpaces()
                if isAtEnd { break }

                if let stop = stopAt, matchesLiteral(stop) {
                    idx += stop.count
                    break
                }

                // Check for \right delimiter closing \left
                if stopAt == "\\right", peek() == "\\", matchesCommand("right") {
                    _ = readCommandName()
                    break
                }

                let base = parseAtomWithScripts()
                out.append(base)
            }
            return out
        }

        private func matchesLiteral(_ lit: String) -> Bool {
            let arr = Array(lit)
            guard idx + arr.count <= chars.count else { return false }
            for i in 0..<arr.count {
                if chars[idx + i] != arr[i] { return false }
            }
            return true
        }

        private func matchesCommand(_ name: String) -> Bool {
            let arr = Array("\\" + name)
            guard idx + arr.count <= chars.count else { return false }
            for i in 0..<arr.count {
                if chars[idx + i] != arr[i] { return false }
            }
            let after = idx + arr.count
            if after < chars.count && chars[after].isLetter { return false }
            return true
        }

        mutating func parseAtomWithScripts() -> String {
            skipSpaces()
            guard !isAtEnd else { return "" }

            // Handle N-ary operators (\sum, \prod, \int, etc.) with optional _ and ^ limits
            if peek() == "\\" {
                let saved = idx
                let cmd = readCommandName()
                if let naryChar = LatexToOmml.naryMap[cmd] {
                    var subXml: String?
                    var supXml: String?
                    while true {
                        skipSpaces()
                        if peek() == "_" {
                            idx += 1
                            subXml = parseArgOmml()
                        } else if peek() == "^" {
                            idx += 1
                            supXml = parseArgOmml()
                        } else {
                            break
                        }
                    }
                    let subHide = subXml == nil ? "<m:subHide m:val=\"1\"/>" : ""
                    let supHide = supXml == nil ? "<m:supHide m:val=\"1\"/>" : ""
                    let limLoc = (cmd == "int" || cmd == "iint" || cmd == "iiint" || cmd == "oint") ? "subSup" : "undOvr"
                    // Consume immediate operand atom for cleaner n-ary attachment if present
                    return "<m:nary><m:naryPr><m:chr m:val=\"\(escapeXML(naryChar))\"/><m:limLoc m:val=\"\(limLoc)\"/>\(subHide)\(supHide)</m:naryPr><m:sub>\(subXml ?? "")</m:sub><m:sup>\(supXml ?? "")</m:sup><m:e></m:e></m:nary>"
                }
                idx = saved
            }

            let base = parseAtom()
            var subXml: String?
            var supXml: String?

            while true {
                skipSpaces()
                if peek() == "_" && subXml == nil {
                    idx += 1
                    subXml = parseArgOmml()
                } else if peek() == "^" && supXml == nil {
                    idx += 1
                    supXml = parseArgOmml()
                } else {
                    break
                }
            }

            if let s = subXml, let p = supXml {
                return "<m:sSubSup><m:e>\(base)</m:e><m:sub>\(s)</m:sub><m:sup>\(p)</m:sup></m:sSubSup>"
            } else if let s = subXml {
                return "<m:sSub><m:e>\(base)</m:e><m:sub>\(s)</m:sub></m:sSub>"
            } else if let p = supXml {
                return "<m:sSup><m:e>\(base)</m:e><m:sup>\(p)</m:sup></m:sSup>"
            }
            return base
        }

        mutating func readDelimiterChar() -> String {
            skipSpaces()
            guard let c = peek() else { return "" }
            if c == "." {
                idx += 1
                return ""
            }
            if c == "\\" {
                let cmd = readCommandName()
                return LatexToOmml.symbolMap[cmd] ?? cmd
            }
            idx += 1
            return String(c)
        }

        mutating func parseAtom() -> String {
            skipSpaces()
            guard let c = peek() else { return "" }

            if c == "{" {
                let group = readBalancedGroup()
                var sub = Parser(group)
                return sub.parseSequence(stopAt: nil)
            }

            if c == "\\" {
                let cmd = readCommandName()
                switch cmd {
                case "frac", "dfrac", "tfrac":
                    let num = parseArgOmml()
                    let den = parseArgOmml()
                    return "<m:f><m:num>\(num)</m:num><m:den>\(den)</m:den></m:f>"

                case "sqrt":
                    skipSpaces()
                    var degXml = ""
                    var degHide = "<m:degHide m:val=\"1\"/>"
                    if peek() == "[" {
                        idx += 1
                        var degStr = ""
                        while let ch = peek(), ch != "]" {
                            degStr.append(ch)
                            idx += 1
                        }
                        if peek() == "]" { idx += 1 }
                        var dp = Parser(degStr)
                        degXml = dp.parseSequence(stopAt: nil)
                        degHide = ""
                    }
                    let rad = parseArgOmml()
                    return "<m:rad><m:radPr>\(degHide)</m:radPr><m:deg>\(degXml)</m:deg><m:e>\(rad)</m:e></m:rad>"

                case "left":
                    let beg = readDelimiterChar()
                    let inner = parseSequence(stopAt: "\\right")
                    let end = readDelimiterChar()
                    return "<m:d><m:dPr><m:begChr m:val=\"\(escapeXML(beg))\"/><m:endChr m:val=\"\(escapeXML(end))\"/></m:dPr><m:e>\(inner)</m:e></m:d>"

                case "text", "textrm", "mathrm", "operatorname", "mbox":
                    let txt = readBalancedGroup()
                    return LatexToOmml.mathRun(txt, style: "p")

                case "textit", "mathit":
                    let txt = readBalancedGroup()
                    return LatexToOmml.mathRun(txt, style: "i")

                case "textbf", "mathbf", "boldsymbol", "bm":
                    let txt = readBalancedGroup()
                    return LatexToOmml.mathRun(txt, style: "b")

                case "mathcal":
                    let txt = readBalancedGroup()
                    let mapped = txt.map { LatexToOmml.mathcalMap[$0] ?? String($0) }.joined()
                    return LatexToOmml.mathRun(mapped, style: "p")

                case "mathbb":
                    let txt = readBalancedGroup()
                    let mapped = txt.map { LatexToOmml.mathbbMap[$0] ?? String($0) }.joined()
                    return LatexToOmml.mathRun(mapped, style: "p")

                case "hat", "bar", "overline", "tilde", "vec", "dot":
                    let inner = parseArgOmml()
                    let accChr: String
                    switch cmd {
                    case "hat": accChr = "\u{0302}"
                    case "bar", "overline": accChr = "\u{0304}"
                    case "tilde": accChr = "\u{0303}"
                    case "vec": accChr = "\u{20D7}"
                    default: accChr = "\u{0307}"
                    }
                    return "<m:acc><m:accPr><m:chr m:val=\"\(accChr)\"/></m:accPr><m:e>\(inner)</m:e></m:acc>"

                case "limits", "nolimits", "displaystyle", "textstyle", "scriptstyle", "big", "Big", "bigg", "Bigg", "bigl", "bigr", "Bigl", "Bigr":
                    return ""

                case "\\":
                    return LatexToOmml.mathRun(" ", style: "p")

                default:
                    if let sym = LatexToOmml.symbolMap[cmd] {
                        return LatexToOmml.mathRun(sym, style: "p")
                    }
                    if LatexToOmml.operatorWords.contains(cmd) {
                        return LatexToOmml.mathRun(cmd, style: "p")
                    }
                    return LatexToOmml.mathRun(cmd, style: "p")
                }
            }

            // Plain single character or number run
            idx += 1
            if c.isNumber {
                var num = String(c)
                while let next = peek(), next.isNumber || next == "." {
                    // Don't consume trailing period if followed by non-digit
                    if next == "." {
                        if let after = peek(1), after.isNumber {
                            num.append(next)
                            idx += 1
                        } else {
                            break
                        }
                    } else {
                        num.append(next)
                        idx += 1
                    }
                }
                return LatexToOmml.mathRun(num, style: "p")
            }

            if c.isLetter {
                return LatexToOmml.mathRun(String(c), style: "i")
            }

            // Operators / punctuation
            let displayChar: String
            switch c {
            case "-": displayChar = "−"
            default: displayChar = String(c)
            }
            return LatexToOmml.mathRun(displayChar, style: "p")
        }
    }
}
