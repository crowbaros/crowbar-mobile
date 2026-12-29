import ExpoModulesCore
import UIKit

/// Fades the edges of the scroll view it hosts, each only as far as content continues past it.
final class CrowbarEdgeFadeView: ExpoView {
  private static let fadeLength: CGFloat = 20

  private let content = UIView()
  private let gradient = CAGradientLayer()
  private weak var scrollView: UIScrollView?
  private var observations: [NSKeyValueObservation] = []

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    addSubview(content)
    content.layer.mask = gradient
  }

  override func mountChildComponentView(_ childComponentView: UIView, index: Int) {
    content.insertSubview(childComponentView, at: index)
    setNeedsLayout()
  }

  override func unmountChildComponentView(_ childComponentView: UIView, index: Int) {
    childComponentView.removeFromSuperview()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    content.frame = bounds
    observe(Self.firstScrollView(in: content))
    updateFades()
  }

  private static func firstScrollView(in view: UIView) -> UIScrollView? {
    for child in view.subviews {
      if let found = child as? UIScrollView ?? firstScrollView(in: child) { return found }
    }
    return nil
  }

  private func observe(_ found: UIScrollView?) {
    guard found !== scrollView else { return }
    scrollView = found
    observations = []
    guard let found else { return }
    observations = [
      found.observe(\.contentOffset) { [weak self] _, _ in self?.updateFades() },
      found.observe(\.contentSize) { [weak self] _, _ in self?.updateFades() },
    ]
  }

  private func updateFades() {
    let height = content.bounds.height
    guard height > 0 else { return }
    var above: CGFloat = 0
    var below: CGFloat = 0
    if let scrollView {
      let offset = scrollView.contentOffset.y
      above = min(1, max(0, offset / Self.fadeLength))
      below = min(
        1, max(0, (scrollView.contentSize.height - scrollView.bounds.height - offset) / Self.fadeLength))
    }
    let edge = min(0.5, Self.fadeLength / height)
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    gradient.frame = content.bounds
    gradient.colors = [
      UIColor.black.withAlphaComponent(1 - above).cgColor,
      UIColor.black.cgColor,
      UIColor.black.cgColor,
      UIColor.black.withAlphaComponent(1 - below).cgColor,
    ]
    gradient.locations = [0, NSNumber(value: edge), NSNumber(value: 1 - edge), 1]
    CATransaction.commit()
  }
}
