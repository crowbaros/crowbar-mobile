import ImageIO
import UIKit
import UniformTypeIdentifiers

/// Lever takes PNG images of up to 2 MiB and scales down any edge longer than 1920 itself.
enum AttachmentImage {
  private static let mostBytes = 2 * 1024 * 1024
  private static let longestEdge: CGFloat = 1920
  private static let mostPixels = 100_000_000

  /// Always encoded again, even a PNG that would fit, because that leaves out where and with what it
  /// was taken. Decoded only at the size it is needed, because a whole photo can take 190 MB.
  static func png(_ source: CGImageSource) -> Data? {
    guard
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = properties[kCGImagePropertyPixelWidth] as? Int,
      let height = properties[kCGImagePropertyPixelHeight] as? Int,
      width > 0, height > 0, width <= mostPixels / height
    else { return nil }
    var edge = min(longestEdge, CGFloat(max(width, height)))
    while edge >= 1 {
      guard let image = scaled(source, to: edge), let data = encode(image) else { return nil }
      if data.count <= mostBytes { return data }
      let fitting = edge * (CGFloat(mostBytes) / CGFloat(data.count)).squareRoot() * 0.95
      edge = min(edge - 1, fitting.rounded(.down))
    }
    return nil
  }

  private static func scaled(_ source: CGImageSource, to edge: CGFloat) -> CGImage? {
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: edge,
    ]
    return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
  }

  /// Eight bits of sRGB. A photo's own wide color would make the file twice as large.
  private static func encode(_ image: CGImage) -> Data? {
    let opaque = [.none, .noneSkipFirst, .noneSkipLast].contains(image.alphaInfo)
    let alpha: CGImageAlphaInfo = opaque ? .noneSkipLast : .premultipliedLast
    guard let space = CGColorSpace(name: CGColorSpace.sRGB),
      let context = CGContext(
        data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: 0,
        space: space, bitmapInfo: alpha.rawValue)
    else { return nil }
    context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
    let data = NSMutableData()
    guard let drawn = context.makeImage(),
      let destination = CGImageDestinationCreateWithData(
        data, UTType.png.identifier as CFString, 1, nil)
    else { return nil }
    CGImageDestinationAddImage(destination, drawn, nil)
    return CGImageDestinationFinalize(destination) ? data as Data : nil
  }
}
