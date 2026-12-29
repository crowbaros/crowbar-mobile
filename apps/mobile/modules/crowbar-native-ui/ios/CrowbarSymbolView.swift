import ExpoModulesCore
import UIKit

final class CrowbarSymbolView: ExpoView {
  private let imageView = UIImageView()

  var name = "" { didSet { if name != oldValue { render() } } }
  var size: CGFloat = 16 { didSet { if size != oldValue { render() } } }
  var weight = "medium" { didSet { if weight != oldValue { render() } } }
  var color: UIColor = .label {
    didSet {
      if color != oldValue {
        imageView.tintColor = color
      }
    }
  }

  /// Degrees. A change turns the symbol in place, as a disclosure chevron does.
  var rotation: CGFloat = 0 {
    didSet {
      guard rotation != oldValue else { return }
      let turned = CGAffineTransform(rotationAngle: rotation * .pi / 180)
      guard window != nil, !UIAccessibility.isReduceMotionEnabled else {
        imageView.transform = turned
        return
      }
      UIView.animate(
        withDuration: 0.22, delay: 0, options: [.curveEaseInOut, .beginFromCurrentState]
      ) { self.imageView.transform = turned }
    }
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    isUserInteractionEnabled = false
    isAccessibilityElement = false
    imageView.contentMode = .scaleAspectFit
    imageView.isUserInteractionEnabled = false
    imageView.isAccessibilityElement = false
    imageView.tintColor = color
    addSubview(imageView)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    imageView.bounds = CGRect(origin: .zero, size: bounds.size)
    imageView.center = CGPoint(x: bounds.midX, y: bounds.midY)
  }

  private func symbolWeight() -> UIImage.SymbolWeight {
    switch weight {
    case "regular": return .regular
    case "semibold": return .semibold
    case "bold": return .bold
    default: return .medium
    }
  }

  private func render() {
    guard !name.isEmpty else {
      imageView.image = nil
      return
    }
    let config = UIImage.SymbolConfiguration(pointSize: size, weight: symbolWeight())
    imageView.image = UIImage(systemName: name, withConfiguration: config)?
      .withRenderingMode(.alwaysTemplate)
    imageView.tintColor = color
  }
}
