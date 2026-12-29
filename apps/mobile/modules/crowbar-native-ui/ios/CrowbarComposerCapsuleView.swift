import ExpoModulesCore
import UIKit

/// Moves the parts of the composer to where React has just put them. React lays the new form out at
/// once, and this starts each part again from where it stands on screen, so later commits, such as
/// streamed text, cannot cut the movement short as they do with LayoutAnimation.
final class CrowbarComposerCapsuleView: ExpoView {
  /// The part that stays put while the text passes it. It steps back until the text is past.
  var crossedPart = 0
  /// Names how the parts are laid out, or is empty until React has measured what that depends on.
  var form = "" {
    didSet {
      guard form != oldValue else { return }
      if oldValue.isEmpty { arriving = true } else { crossing = true }
      setNeedsLayout()
    }
  }
  /// The width of `crossedPart`, which the text beside it makes room for.
  var crossedWidth: CGFloat = 0 {
    didSet {
      guard crossedWidth != oldValue else { return }
      shifted = true
      setNeedsLayout()
    }
  }

  var outlineColor: UIColor = .clear {
    didSet { outline.layer.borderColor = outlineColor.cgColor }
  }
  var outlineRadius: CGFloat = 0 { didSet { outline.layer.cornerRadius = outlineRadius } }

  private static let duration: TimeInterval = 0.26

  private var arriving = false
  private var crossing = false
  private var shifted = false
  private var laidOut = CGSize.zero
  /// Drawn here because the border of a React Native view does not follow its frame as that moves.
  private let outline = UIView()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    outline.isUserInteractionEnabled = false
    outline.layer.borderWidth = 1
    outline.layer.cornerCurve = .continuous
    // React can resize this view while it is laying itself out, and UIKit then skips another pass.
    outline.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    addSubview(outline)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    outline.frame = bounds
    let before = laidOut
    laidOut = bounds.size
    let resized = before.height != bounds.height
    let moving = !form.isEmpty && !arriving && (crossing || shifted || resized)
    let passing = crossing
    arriving = false
    crossing = false
    shifted = false
    // A new width is a rotation or another window size, which UIKit already animates.
    guard moving, before.width == bounds.width, window != nil,
      !UIAccessibility.isReduceMotionEnabled
    else { return }

    // The composer rests on its bottom edge, so that is what its parts are measured from. React can
    // commit twice before the screen is drawn, so the start is what is on screen, not `before`.
    let grown = bounds.height - (layer.presentation()?.bounds.height ?? before.height)
    let moves = subviews.map { part in
      (part, part.frame, (part.layer.presentation()?.frame ?? part.frame).offsetBy(dx: 0, dy: grown))
    }
    UIView.performWithoutAnimation {
      for (part, _, start) in moves {
        part.layer.removeAllAnimations()
        part.frame = start
        part.layoutIfNeeded()
      }
    }
    UIView.animate(
      withDuration: Self.duration, delay: 0, options: [.curveEaseInOut, .allowUserInteraction]
    ) {
      for (part, end, _) in moves {
        part.frame = end
        part.layoutIfNeeded()
      }
    }
    if passing, subviews.indices.contains(crossedPart) { stepBack(subviews[crossedPart]) }
  }

  private func stepBack(_ part: UIView) {
    let fade = CAKeyframeAnimation(keyPath: "opacity")
    fade.values = [1, 0, 0, 1]
    fade.keyTimes = [0, 0.25, 0.65, 1]
    fade.duration = Self.duration
    part.layer.add(fade, forKey: "stepBack")
  }
}
