import AppKit
import CoreGraphics
import Foundation

let outPath = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "icon_1024.png"
let size: CGFloat = 1024
let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: Int(size),
    pixelsHigh: Int(size),
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: 0,
    bitsPerPixel: 0
)!

NSGraphicsContext.saveGraphicsState()
let ctx = NSGraphicsContext(bitmapImageRep: rep)!
NSGraphicsContext.current = ctx
let cg = ctx.cgContext

// Squircle dark slate background
let rect = CGRect(x: 44, y: 44, width: size - 88, height: size - 88)
let bgPath = CGPath(roundedRect: rect, cornerWidth: 210, cornerHeight: 210, transform: nil)
cg.addPath(bgPath)
cg.clip()

let cs = CGColorSpaceCreateDeviceRGB()
let grad = CGGradient(
    colorsSpace: cs,
    colors: [
        CGColor(red: 0.07, green: 0.11, blue: 0.19, alpha: 1),
        CGColor(red: 0.13, green: 0.21, blue: 0.34, alpha: 1),
    ] as CFArray,
    locations: [0, 1]
)!
cg.drawLinearGradient(grad, start: CGPoint(x: 0, y: size), end: CGPoint(x: size, y: 0), options: [])

// Stylized tactical court arc
cg.setStrokeColor(CGColor(red: 0.98, green: 0.45, blue: 0.09, alpha: 0.35))
cg.setLineWidth(14)
cg.strokeEllipse(in: CGRect(x: 180, y: 180, width: 664, height: 664))

// Basketball circle in center-upper
let ballRect = CGRect(x: 292, y: 312, width: 440, height: 440)
let bGrad = CGGradient(
    colorsSpace: cs,
    colors: [
        CGColor(red: 0.99, green: 0.56, blue: 0.16, alpha: 1),
        CGColor(red: 0.85, green: 0.31, blue: 0.05, alpha: 1),
    ] as CFArray,
    locations: [0, 1]
)!
cg.saveGState()
cg.addEllipse(in: ballRect)
cg.clip()
cg.drawLinearGradient(bGrad, start: CGPoint(x: 292, y: 752), end: CGPoint(x: 732, y: 312), options: [])
cg.setStrokeColor(CGColor(red: 0.12, green: 0.08, blue: 0.05, alpha: 0.85))
cg.setLineWidth(14)
cg.move(to: CGPoint(x: 292, y: 532))
cg.addLine(to: CGPoint(x: 732, y: 532))
cg.move(to: CGPoint(x: 512, y: 312))
cg.addLine(to: CGPoint(x: 512, y: 752))
cg.strokePath()
cg.restoreGState()

// Tactical pass arrow overlay
cg.setStrokeColor(CGColor(red: 0.22, green: 0.74, blue: 0.97, alpha: 1))
cg.setLineWidth(18)
cg.setLineCap(.round)
cg.move(to: CGPoint(x: 230, y: 240))
cg.addCurve(to: CGPoint(x: 790, y: 250), control1: CGPoint(x: 420, y: 140), control2: CGPoint(x: 610, y: 140))
cg.strokePath()

NSGraphicsContext.restoreGraphicsState()

if let pngData = rep.representation(using: .png, properties: [:]) {
    try pngData.write(to: URL(fileURLWithPath: outPath))
}
