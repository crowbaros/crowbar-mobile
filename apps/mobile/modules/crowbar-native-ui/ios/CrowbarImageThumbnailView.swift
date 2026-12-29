import ExpoModulesCore
import UIKit

/// Draws a stored image inline and gives the viewer a place to grow from and shrink back into.
final class CrowbarImageThumbnailView: ExpoView {
  private static let mounted = NSMapTable<NSString, CrowbarImageThumbnailView>.strongToWeakObjects()

  static func view(for source: String) -> CrowbarImageThumbnailView? {
    mounted.object(forKey: source as NSString)
  }

  let imageView = UIImageView()
  /// Clips instead of this view, whose own clipping React manages: it masks the subviews blank.
  private let frameView = UIView()
  private var stored: StoredImage?

  /// How much of an image may be cut off for it to fill the frame. Longer ones are shown whole.
  var maxCrop: CGFloat = 0 { didSet { setNeedsLayout() } }

  var cornerRadius: CGFloat = 0 { didSet { frameView.layer.cornerRadius = cornerRadius } }

  /// The part of `imageView` that is inside the frame.
  var visibleFrame: CGRect { imageView.frame.intersection(bounds) }

  /// An image shown whole has square corners inside the rounded frame.
  var visibleCornerRadius: CGFloat {
    let fills = visibleFrame.insetBy(dx: -0.5, dy: -0.5).contains(bounds)
    return fills ? cornerRadius : 0
  }

  var source = "" {
    didSet {
      guard source != oldValue else { return }
      unregister(oldValue)
      register()
    }
  }

  var imageId: String? {
    didSet {
      guard imageId != oldValue else { return }
      let appearing = stored == nil && window != nil
      stored = imageId.flatMap { CrowbarImageStore.shared[$0] }
      imageView.image = stored?.thumbnail
      imageView.backgroundColor = stored?.hasAlpha == true ? .transparencyGrid : nil
      setNeedsLayout()
      guard appearing, stored != nil, !UIAccessibility.isReduceMotionEnabled else { return }
      imageView.alpha = 0
      UIView.animate(withDuration: 0.2, delay: 0, options: .allowUserInteraction) {
        self.imageView.alpha = 1
      }
    }
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    isUserInteractionEnabled = false
    frameView.clipsToBounds = true
    frameView.layer.cornerCurve = .continuous
    addSubview(frameView)
    imageView.contentMode = .scaleAspectFill
    imageView.clipsToBounds = true
    frameView.addSubview(imageView)
  }

  deinit { unregister(source) }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    register()
  }

  private func register() {
    guard window != nil, !source.isEmpty else { return }
    Self.mounted.setObject(self, forKey: source as NSString)
  }

  private func unregister(_ source: String) {
    if Self.view(for: source) === self { Self.mounted.removeObject(forKey: source as NSString) }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    frameView.frame = bounds
    guard let size = stored?.size, bounds.width > 0, bounds.height > 0 else {
      imageView.frame = bounds
      return
    }
    let fill = max(bounds.width / size.width, bounds.height / size.height)
    let fit = min(bounds.width / size.width, bounds.height / size.height)
    let crops = fill <= 1 && 1 - fit / fill <= maxCrop
    // Small images keep their own size, since enlarging them here only blurs them.
    let scale = crops ? fill : min(1, fit)
    let shown = CGSize(width: max(1, size.width * scale), height: max(1, size.height * scale))
    // The top of a phone screenshot, with its title, says more than its middle.
    let isCutPortrait = crops && size.height > size.width
    imageView.frame = CGRect(
      x: (bounds.width - shown.width) / 2,
      y: isCutPortrait ? 0 : (bounds.height - shown.height) / 2,
      width: shown.width, height: shown.height)
  }
}

extension UIColor {
  /// The usual checkerboard, so both dark and light ink on a transparent image stay readable.
  static let transparencyGrid: UIColor = {
    let cell: CGFloat = 6
    let tile = UIGraphicsImageRenderer(size: CGSize(width: cell * 2, height: cell * 2)).image {
      UIColor(white: 0.62, alpha: 1).setFill()
      $0.fill(CGRect(x: 0, y: 0, width: cell * 2, height: cell * 2))
      UIColor(white: 0.7, alpha: 1).setFill()
      $0.fill(CGRect(x: 0, y: 0, width: cell, height: cell))
      $0.fill(CGRect(x: cell, y: cell, width: cell, height: cell))
    }
    return UIColor(patternImage: tile)
  }()
}
