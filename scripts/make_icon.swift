import Cocoa

/// Renders the official 7note Brand App Icon:
/// Deep Ink (#121015) macOS squircle + crisp editorial serif "7" fused with a curved paper sheet,
/// folded Plum (#4B2546 -> #7A2F68) top-right corner, and three silver note lines.
func renderIcon(size: Int, to path: String) {
    let s = CGFloat(size)
    let rep = NSBitmapImageRep(
        bitmapDataPlanes: nil,
        pixelsWide: size,
        pixelsHigh: size,
        bitsPerSample: 8,
        samplesPerPixel: 4,
        hasAlpha: true,
        isPlanar: false,
        colorSpaceName: .deviceRGB,
        bytesPerRow: 0,
        bitsPerPixel: 0
    )!

    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let ctx = NSGraphicsContext.current!.cgContext
    let cs = CGColorSpaceCreateDeviceRGB()

    // Coordinate helper: map normalized 0..1000 top-left SVG space to CoreGraphics bottom-left coords
    func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
        CGPoint(x: x / 1000.0 * s, y: (1.0 - y / 1000.0) * s)
    }

    // 1. macOS Squircle Base (82% inset with subtle ambient shadow)
    let pad = s * 0.09
    let rect = CGRect(x: pad, y: pad, width: s - pad * 2, height: s - pad * 2)
    let cornerR = rect.width * 0.225
    let squircle = CGPath(roundedRect: rect, cornerWidth: cornerR, cornerHeight: cornerR, transform: nil)

    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -s * 0.016), blur: s * 0.036, color: NSColor(white: 0, alpha: 0.34).cgColor)
    ctx.addPath(squircle)
    ctx.setFillColor(NSColor(calibratedRed: 0.071, green: 0.063, blue: 0.082, alpha: 1.0).cgColor)
    ctx.fillPath()
    ctx.restoreGState()

    // Clip to squircle body
    ctx.saveGState()
    ctx.addPath(squircle)
    ctx.clip()

    // Deep Ink (#121015) subtle radial/linear tonal depth
    let bgColors = [
        NSColor(calibratedRed: 0.118, green: 0.102, blue: 0.137, alpha: 1.0).cgColor,
        NSColor(calibratedRed: 0.071, green: 0.063, blue: 0.082, alpha: 1.0).cgColor,
        NSColor(calibratedRed: 0.052, green: 0.046, blue: 0.062, alpha: 1.0).cgColor,
    ] as CFArray
    let bgGrad = CGGradient(colorsSpace: cs, colors: bgColors, locations: [0.0, 0.55, 1.0])!
    ctx.drawLinearGradient(bgGrad, start: CGPoint(x: rect.minX, y: rect.maxY), end: CGPoint(x: rect.maxX, y: rect.minY), options: [])

    // Very soft plum ambient glow near upper-right behind the folded corner
    let glowColors = [
        NSColor(calibratedRed: 0.38, green: 0.16, blue: 0.34, alpha: 0.22).cgColor,
        NSColor(calibratedRed: 0.38, green: 0.16, blue: 0.34, alpha: 0.0).cgColor,
    ] as CFArray
    let glowGrad = CGGradient(colorsSpace: cs, colors: glowColors, locations: [0.0, 1.0])!
    ctx.drawRadialGradient(glowGrad, startCenter: pt(720, 320), startRadius: 0, endCenter: pt(720, 320), endRadius: s * 0.38, options: [])

    // 2. Curved Note Sheet (right side fused seamlessly along the "7" diagonal stem)
    let pagePath = CGMutablePath()
    pagePath.move(to: pt(652, 265))
    // Top-right curve into folded corner edge
    pagePath.addLine(to: pt(766, 396))
    // Right curved outer edge of the paper sheet sweeping down
    pagePath.addCurve(to: pt(676, 686), control1: pt(744, 505), control2: pt(712, 608))
    // Soft rounded bottom-right corner
    pagePath.addCurve(to: pt(582, 742), control1: pt(656, 724), control2: pt(624, 742))
    // Flat bottom edge meeting the base of the "7" stem
    pagePath.addLine(to: pt(390, 742))
    // Inner curve rising cleanly along the right edge of the "7" diagonal stem
    pagePath.addCurve(to: pt(652, 265), control1: pt(448, 578), control2: pt(542, 412))
    pagePath.closeSubpath()

    // Soft drop shadow under paper page
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: s * 0.008, height: -s * 0.016), blur: s * 0.028, color: NSColor(white: 0, alpha: 0.42).cgColor)
    ctx.addPath(pagePath)
    ctx.setFillColor(NSColor(calibratedRed: 0.92, green: 0.92, blue: 0.93, alpha: 1.0).cgColor)
    ctx.fillPath()
    ctx.restoreGState()

    // Paper sheet gradient (Editorial Paper #F7F5F2 -> Silver #C9CACE shading)
    ctx.saveGState()
    ctx.addPath(pagePath)
    ctx.clip()
    let pageColors = [
        NSColor(calibratedRed: 0.969, green: 0.961, blue: 0.949, alpha: 1.0).cgColor,
        NSColor(calibratedRed: 0.885, green: 0.882, blue: 0.892, alpha: 1.0).cgColor,
        NSColor(calibratedRed: 0.765, green: 0.768, blue: 0.785, alpha: 1.0).cgColor,
    ] as CFArray
    let pageGrad = CGGradient(colorsSpace: cs, colors: pageColors, locations: [0.0, 0.62, 1.0])!
    ctx.drawLinearGradient(pageGrad, start: pt(520, 320), end: pt(730, 735), options: [])

    // Subtle crease shadow cast by the "7" stem onto the left side of the paper
    let creaseColors = [
        NSColor(calibratedRed: 0.07, green: 0.06, blue: 0.08, alpha: 0.24).cgColor,
        NSColor(calibratedRed: 0.07, green: 0.06, blue: 0.08, alpha: 0.0).cgColor,
    ] as CFArray
    let creaseGrad = CGGradient(colorsSpace: cs, colors: creaseColors, locations: [0.0, 1.0])!
    ctx.drawLinearGradient(creaseGrad, start: pt(455, 520), end: pt(535, 550), options: [])

    // 3 crisp silver horizontal note lines on the paper
    ctx.setStrokeColor(NSColor(calibratedRed: 0.42, green: 0.42, blue: 0.45, alpha: 0.72).cgColor)
    ctx.setLineWidth(s * 0.025)
    ctx.setLineCap(.round)
    let lines: [(CGFloat, CGFloat, CGFloat)] = [
        (554, 672, 488),
        (522, 650, 560),
        (492, 624, 632),
    ]
    for (x1, x2, y) in lines {
        ctx.move(to: pt(x1, y))
        ctx.addLine(to: pt(x2, y))
        ctx.strokePath()
    }

    // Soft cast shadow directly beneath the folded Plum corner
    let curlShadow = CGMutablePath()
    curlShadow.move(to: pt(652, 265))
    curlShadow.addLine(to: pt(766, 396))
    curlShadow.addCurve(to: pt(644, 410), control1: pt(730, 408), control2: pt(680, 416))
    curlShadow.addCurve(to: pt(652, 265), control1: pt(622, 382), control2: pt(632, 315))
    curlShadow.closeSubpath()
    ctx.addPath(curlShadow)
    ctx.setFillColor(NSColor(calibratedRed: 0.07, green: 0.05, blue: 0.09, alpha: 0.20).cgColor)
    ctx.fillPath()
    ctx.restoreGState()

    // 3. Folded Plum Corner (#4B2546 -> #7E316A)
    let cornerPath = CGMutablePath()
    cornerPath.move(to: pt(652, 265))
    cornerPath.addCurve(to: pt(766, 396), control1: pt(716, 286), control2: pt(756, 334))
    cornerPath.addCurve(to: pt(655, 376), control1: pt(728, 380), control2: pt(686, 384))
    cornerPath.addCurve(to: pt(652, 265), control1: pt(634, 344), control2: pt(638, 298))
    cornerPath.closeSubpath()

    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: -s * 0.004, height: -s * 0.010), blur: s * 0.016, color: NSColor(white: 0, alpha: 0.35).cgColor)
    ctx.addPath(cornerPath)
    ctx.setFillColor(NSColor(calibratedRed: 0.294, green: 0.145, blue: 0.275, alpha: 1.0).cgColor)
    ctx.fillPath()
    ctx.restoreGState()

    ctx.saveGState()
    ctx.addPath(cornerPath)
    ctx.clip()
    let plumColors = [
        NSColor(calibratedRed: 0.565, green: 0.212, blue: 0.455, alpha: 1.0).cgColor,
        NSColor(calibratedRed: 0.345, green: 0.149, blue: 0.314, alpha: 1.0).cgColor,
        NSColor(calibratedRed: 0.212, green: 0.094, blue: 0.200, alpha: 1.0).cgColor,
    ] as CFArray
    let plumGrad = CGGradient(colorsSpace: cs, colors: plumColors, locations: [0.0, 0.52, 1.0])!
    ctx.drawLinearGradient(plumGrad, start: pt(662, 270), end: pt(758, 396), options: [])
    ctx.restoreGState()

    // 4. Editorial Serif "7" (Crisp Paper-White silhouette fused with the page)
    let sevenPath = CGMutablePath()
    // Top-left serif beak
    sevenPath.move(to: pt(244, 392))
    sevenPath.addCurve(to: pt(302, 264), control1: pt(256, 336), control2: pt(276, 286))
    // Top horizontal bar sweeping right to meet the top of the page
    sevenPath.addLine(to: pt(652, 265))
    // Outer right edge of the sweeping diagonal stroke down to base
    sevenPath.addCurve(to: pt(406, 742), control1: pt(544, 412), control2: pt(454, 574))
    // Base of stem curving gently left
    sevenPath.addCurve(to: pt(302, 748), control1: pt(364, 746), control2: pt(330, 749))
    // Inner left edge of the sweeping diagonal stroke rising back up
    sevenPath.addCurve(to: pt(554, 356), control1: pt(364, 580), control2: pt(448, 456))
    // Underside of the top bar sweeping left into the classic editorial serif bracket
    sevenPath.addLine(to: pt(368, 356))
    sevenPath.addCurve(to: pt(254, 398), control1: pt(312, 356), control2: pt(274, 368))
    sevenPath.addCurve(to: pt(244, 392), control1: pt(246, 400), control2: pt(243, 396))
    sevenPath.closeSubpath()

    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: s * 0.004, height: -s * 0.012), blur: s * 0.022, color: NSColor(white: 0, alpha: 0.40).cgColor)
    ctx.addPath(sevenPath)
    ctx.setFillColor(NSColor(calibratedRed: 0.975, green: 0.970, blue: 0.962, alpha: 1.0).cgColor)
    ctx.fillPath()
    ctx.restoreGState()

    ctx.saveGState()
    ctx.addPath(sevenPath)
    ctx.clip()
    let sevenColors = [
        NSColor(calibratedRed: 1.0, green: 0.996, blue: 0.990, alpha: 1.0).cgColor,
        NSColor(calibratedRed: 0.945, green: 0.937, blue: 0.925, alpha: 1.0).cgColor,
        NSColor(calibratedRed: 0.855, green: 0.848, blue: 0.842, alpha: 1.0).cgColor,
    ] as CFArray
    let sevenGrad = CGGradient(colorsSpace: cs, colors: sevenColors, locations: [0.0, 0.65, 1.0])!
    ctx.drawLinearGradient(sevenGrad, start: pt(300, 265), end: pt(410, 745), options: [])
    ctx.restoreGState()

    // Subtle inner rim highlight on squircle
    ctx.addPath(squircle)
    ctx.setStrokeColor(NSColor(white: 1.0, alpha: 0.11).cgColor)
    ctx.setLineWidth(max(1.0, s * 0.006))
    ctx.strokePath()

    ctx.restoreGState()
    NSGraphicsContext.restoreGraphicsState()

    let data = rep.representation(using: .png, properties: [:])!
    try! data.write(to: URL(fileURLWithPath: path))
}

let outDir = CommandLine.arguments[1]
let sizes: [(String, Int)] = [
    ("icon_16x16.png", 16),
    ("icon_16x16@2x.png", 32),
    ("icon_32x32.png", 32),
    ("icon_32x32@2x.png", 64),
    ("icon_128x128.png", 128),
    ("icon_128x128@2x.png", 256),
    ("icon_256x256.png", 256),
    ("icon_256x256@2x.png", 512),
    ("icon_512x512.png", 512),
    ("icon_512x512@2x.png", 1024),
]

try! FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)
for (name, px) in sizes {
    renderIcon(size: px, to: "\(outDir)/\(name)")
}
