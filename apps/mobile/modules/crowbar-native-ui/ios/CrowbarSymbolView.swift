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
    guard imageView.frame != bounds else { return }
    imageView.frame = bounds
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
