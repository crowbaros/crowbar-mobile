import ImageIO
import UIKit
import UniformTypeIdentifiers

/// An image from the machine. Its bytes are untrusted, so nothing decodes it past a fixed budget.
final class StoredImage {
  let id = UUID().uuidString
  let data: Data
  let type: UTType
  /// Upright size in pixels.
  let size: CGSize
  let hasAlpha: Bool
  let thumbnail: UIImage
  private let frameCount: Int

  /// The largest image the host makes is 20 MB.
  private static let maxBytes = 32 * 1024 * 1024
  /// Room for a 48 MP photo. A few kilobytes can claim gigabytes of pixels.
  private static let maxPixels: CGFloat = 50_000_000
  private static let maxSide: CGFloat = 32_768
  private static let types: [UTType] = [.png, .jpeg, .webP, .gif]
  /// The inline frames in pixels on a 3x screen. A single image mostly fits its frame, one of
  /// several fills it.
  private static let previewFrame = CGSize(width: 720, height: 540)
  private static let stripFrame = CGSize(width: 288, height: 204)

  init?(base64: String) {
    guard base64.utf8.count <= Self.maxBytes / 3 * 4 + 4,
      let data = Data(base64Encoded: base64),
      let source = Self.source(data),
      let type = (CGImageSourceGetType(source) as String?).flatMap(UTType.init),
      Self.types.contains(type),
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = properties[kCGImagePropertyPixelWidth] as? CGFloat,
      let height = properties[kCGImagePropertyPixelHeight] as? CGFloat,
      width >= 1, height >= 1, max(width, height) <= Self.maxSide,
      width * height <= Self.maxPixels
    else { return nil }

    let orientation = properties[kCGImagePropertyOrientation] as? Int ?? 1
    let size =
      orientation >= 5 ? CGSize(width: height, height: width) : CGSize(width: width, height: height)
    let preview = min(Self.previewFrame.width / size.width, Self.previewFrame.height / size.height)
    let strip = max(Self.stripFrame.width / size.width, Self.stripFrame.height / size.height)
    guard Self.isWhole(data, type),
      let thumbnail = Self.render(source, size: size, scale: max(preview * 1.15, strip), maxPixels: 1_000_000)
    else { return nil }

    self.data = data
    self.type = type
    self.size = size
    self.hasAlpha = properties[kCGImagePropertyHasAlpha] as? Bool ?? false
    self.thumbnail = UIImage(cgImage: thumbnail)
    self.frameCount = CGImageSourceGetCount(source)
    bytes = data.count + thumbnail.bytesPerRow * thumbnail.height
  }

  let bytes: Int

  /// The image at full-screen quality, animated when its frames fit in memory.
  func decoded(animated: Bool) -> UIImage? {
    guard let source = Self.source(data) else { return nil }
    if animated, let animation = animation(source) { return animation }
    return Self.render(source, size: size, scale: 1, maxPixels: 12_000_000).map(UIImage.init)
  }

  private func animation(_ source: CGImageSource) -> UIImage? {
    guard frameCount > 1, frameCount <= 600 else { return nil }
    let budget: CGFloat = 12_000_000 / CGFloat(frameCount)
    guard size.width * size.height <= budget * 6 else { return nil }
    var frames: [(image: UIImage, delay: Double)] = []
    for index in 0..<frameCount {
      guard let frame = Self.render(source, index: index, size: size, scale: 1, maxPixels: budget)
      else { return nil }
      frames.append((UIImage(cgImage: frame), Self.delay(source, index)))
    }
    // UIKit gives every frame the same time, so a slower frame repeats. Repeats share one bitmap.
    let total = frames.reduce(0) { $0 + $1.delay }
    let tick = max(0.02, total / 1_000)
    let timeline = frames.flatMap { frame in
      Array(repeating: frame.image, count: max(1, Int((frame.delay / tick).rounded())))
    }
    return UIImage.animatedImage(with: timeline, duration: Double(timeline.count) * tick)
  }

  /// ImageIO draws a PNG or JPEG that ends early and fills in the rest, and reports no error.
  private static func isWhole(_ data: Data, _ type: UTType) -> Bool {
    let end: Data
    switch type {
    case .png: end = Data("IEND".utf8)
    case .jpeg: end = Data([0xFF, 0xD9])
    default: return true
    }
    return data.range(of: end, options: .backwards) != nil
  }

  private static func source(_ data: Data) -> CGImageSource? {
    CGImageSourceCreateWithData(
      data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary)
  }

  private static func render(
    _ source: CGImageSource, index: Int = 0, size: CGSize, scale: CGFloat, maxPixels: CGFloat
  ) -> CGImage? {
    let budget = (maxPixels / (size.width * size.height)).squareRoot()
    let longest = max(size.width, size.height)
    // Core Animation cannot draw a layer image with a side over 16,384 pixels.
    let edge = max(1, min(longest * min(1, scale, budget), 16_384))
    return CGImageSourceCreateThumbnailAtIndex(
      source, index,
      [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceShouldCacheImmediately: true,
        kCGImageSourceThumbnailMaxPixelSize: edge,
      ] as CFDictionary)
  }

  private static func delay(_ source: CGImageSource, _ index: Int) -> Double {
    let properties = CGImageSourceCopyPropertiesAtIndex(source, index, nil) as? [CFString: Any]
    let formats: [(CFString, CFString, CFString)] = [
      (
        kCGImagePropertyGIFDictionary, kCGImagePropertyGIFUnclampedDelayTime,
        kCGImagePropertyGIFDelayTime
      ),
      (
        kCGImagePropertyPNGDictionary, kCGImagePropertyAPNGUnclampedDelayTime,
        kCGImagePropertyAPNGDelayTime
      ),
      (
        kCGImagePropertyWebPDictionary, kCGImagePropertyWebPUnclampedDelayTime,
        kCGImagePropertyWebPDelayTime
      ),
    ]
    for (dictionary, unclamped, clamped) in formats {
      guard let values = properties?[dictionary] as? [CFString: Any] else { continue }
      let delay = values[unclamped] as? Double ?? values[clamped] as? Double ?? 0.1
      // Browsers play frames with almost no delay at 10 a second.
      return delay < 0.011 ? 0.1 : min(delay, 10)
    }
    return 0.1
  }
}

/// Holds images for JS, which keeps only their ids and says when to let go.
final class CrowbarImageStore {
  static let shared = CrowbarImageStore()

  /// One at a time, so several large images never decode together.
  let queue = DispatchQueue(label: "org.crowbaros.images", qos: .userInitiated)
  private let lock = NSLock()
  private var images: [String: StoredImage] = [:]

  subscript(id: String) -> StoredImage? { lock.withLock { images[id] } }

  func open(base64: String) -> StoredImage? {
    guard let image = autoreleasepool(invoking: { StoredImage(base64: base64) }) else { return nil }
    lock.withLock { images[image.id] = image }
    return image
  }

  func release(_ id: String) {
    lock.withLock { _ = images.removeValue(forKey: id) }
  }

  func clear() {
    lock.withLock { images.removeAll() }
  }
}
