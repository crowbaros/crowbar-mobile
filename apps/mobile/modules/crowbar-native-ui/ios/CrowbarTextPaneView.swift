import ExpoModulesCore
import UIKit

/// Read-only, selectable text that scrolls itself. TextKit lays out only what is visible, so a page
/// of a megabyte opens at once, where a React Native Text would measure all of it first.
final class CrowbarTextPaneView: ExpoView, UITextViewDelegate {
  let onPosition = EventDispatcher()

  private static let edgeTolerance: CGFloat = 24

  private let textView = UITextView(usingTextLayoutManager: true)
  private var laidOut = false
  private var following = false
  private var reported: (atEnd: Bool, nearEnd: Bool)?

  var text = "" { didSet { if text != oldValue { show(from: oldValue) } } }
  var textColor: UIColor = .label { didSet { if textColor != oldValue { restyle() } } }
  var monospaced = true { didSet { if monospaced != oldValue { restyle() } } }
  var fontSize: CGFloat = 13 { didSet { if fontSize != oldValue { restyle() } } }
  var startAtEnd = false
  var initialOffset: CGFloat = 0
  var bottomInset: CGFloat = 0 {
    didSet {
      textView.contentInset.bottom = bottomInset
      textView.verticalScrollIndicatorInsets.bottom = bottomInset
    }
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    textView.isEditable = false
    textView.isSelectable = true
    textView.backgroundColor = .clear
    textView.contentInsetAdjustmentBehavior = .never
    textView.textContainerInset = UIEdgeInsets(top: 12, left: 11, bottom: 12, right: 11)
    textView.alwaysBounceVertical = true
    textView.delegate = self
    addSubview(textView)
    registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) {
      (view: CrowbarTextPaneView, _: UITraitCollection) in view.restyle()
    }
    restyle()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    let resized = textView.frame.size != bounds.size
    textView.frame = bounds
    guard !bounds.isEmpty else { return }
    if !laidOut, !text.isEmpty {
      laidOut = true
      place()
    } else if resized, following {
      scrollToEnd(animated: false)
    }
    report()
  }

  func scrollToEnd(animated: Bool) {
    following = true
    guard animated, !UIAccessibility.isReduceMotionEnabled else { return settleAtEnd() }
    UIView.transition(
      with: textView, duration: 0.2, options: [.transitionCrossDissolve, .allowUserInteraction]
    ) { self.settleAtEnd() }
  }

  /// TextKit only estimates the height of text it has not laid out, and corrects the estimate as the
  /// end comes into view, so approach it until it holds still.
  private func settleAtEnd() {
    guard let manager = textView.textLayoutManager else { return }
    UIView.performWithoutAnimation {
      for _ in 0..<8 {
        manager.enumerateTextLayoutFragments(
          from: manager.documentRange.endLocation, options: [.reverse, .ensuresLayout]
        ) { _ in false }
        let end = maxOffset
        textView.setContentOffset(CGPoint(x: 0, y: end), animated: false)
        textView.layoutIfNeeded()
        manager.textViewportLayoutController.layoutViewport()
        if abs(maxOffset - end) < 1 { break }
      }
    }
    report()
  }

  private var maxOffset: CGFloat {
    max(0, textView.contentSize.height + bottomInset - textView.bounds.height)
  }

  private var attributes: [NSAttributedString.Key: Any] {
    let base =
      monospaced
      ? UIFont.monospacedSystemFont(ofSize: fontSize, weight: .regular)
      : UIFont.systemFont(ofSize: fontSize)
    let paragraph = NSMutableParagraphStyle()
    paragraph.lineSpacing = 3
    paragraph.lineBreakMode = .byWordWrapping
    return [
      .font: UIFontMetrics.default.scaledFont(for: base),
      .foregroundColor: textColor,
      .paragraphStyle: paragraph,
    ]
  }

  private func restyle() {
    let all = NSRange(location: 0, length: textView.textStorage.length)
    textView.textStorage.setAttributes(attributes, range: all)
  }

  private func place() {
    if initialOffset > 0 {
      textView.layoutIfNeeded()
      textView.contentOffset = CGPoint(x: 0, y: min(initialOffset, maxOffset))
    } else if startAtEnd {
      scrollToEnd(animated: false)
    }
  }

  private func show(from old: String) {
    let storage = textView.textStorage
    if !old.isEmpty, text.hasPrefix(old) {
      let added = (text as NSString).substring(from: (old as NSString).length)
      storage.append(NSAttributedString(string: added, attributes: attributes))
    } else {
      let offset = textView.contentOffset
      storage.setAttributedString(NSAttributedString(string: text, attributes: attributes))
      if laidOut {
        textView.layoutIfNeeded()
        textView.contentOffset = CGPoint(x: 0, y: min(offset.y, maxOffset))
      }
    }
    if laidOut, following { scrollToEnd(animated: false) }
    reported = nil
    setNeedsLayout()
  }

  func scrollViewDidScroll(_ scrollView: UIScrollView) {
    if scrollView.isDragging || scrollView.isDecelerating {
      following = scrollView.contentOffset.y >= maxOffset - Self.edgeTolerance
    }
    report()
  }

  func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
    if !decelerate { report(settled: true) }
  }

  func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { report(settled: true) }

  func scrollViewDidEndScrollingAnimation(_ scrollView: UIScrollView) { report(settled: true) }

  private func report(settled: Bool = false) {
    guard laidOut else { return }
    let remaining = maxOffset - textView.contentOffset.y
    let atEnd = remaining <= Self.edgeTolerance
    let nearEnd = remaining <= textView.bounds.height
    if !settled, let reported, reported.atEnd == atEnd, reported.nearEnd == nearEnd { return }
    reported = (atEnd, nearEnd)
    onPosition(["offset": textView.contentOffset.y, "atEnd": atEnd, "nearEnd": nearEnd])
  }
}
