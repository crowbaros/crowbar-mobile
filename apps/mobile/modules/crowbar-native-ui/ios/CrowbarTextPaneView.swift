import ExpoModulesCore
import UIKit

/// Read-only, selectable text that scrolls itself. TextKit lays out only what is visible, so a page
/// of a megabyte opens at once, where a React Native Text would measure all of it first.
final class CrowbarTextPaneView: ExpoView, UITextViewDelegate {
  let onPosition = EventDispatcher()

  private static let edgeTolerance: CGFloat = 24

  private let textView = UITextView(usingTextLayoutManager: true)
  private var laidOut = false
  /// New text keeps the end in view. Only text that is still growing starts this by being read to
  /// its end. In finished text the next page belongs below what is being read.
  private var following = false
  /// Set while this view moves the text itself. Every other scroll is the reader's, whether by
  /// touch, a tap on the status bar, a keyboard or VoiceOver.
  private var moving = false
  private var reported: (atEnd: Bool, nearEnd: Bool)?

  var text = "" { didSet { show(from: oldValue) } }
  var textColor: UIColor = .label { didSet { if textColor != oldValue { restyle() } } }
  var monospaced = true { didSet { if monospaced != oldValue { restyle() } } }
  var fontSize: CGFloat = 13 { didSet { if fontSize != oldValue { restyle() } } }
  var live = false
  var startAtEnd = false
  var initialOffset: CGFloat = 0
  var bottomInset: CGFloat = 0 {
    didSet {
      move { textView.contentInset.bottom = bottomInset }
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
    move { textView.frame = bounds }
    guard !bounds.isEmpty else { return }
    if !laidOut, !text.isEmpty {
      laidOut = true
      place()
    } else if resized, following {
      scrollToEnd(animated: false)
    }
    report()
  }

  private func move(_ change: () -> Void) {
    let outer = moving
    moving = true
    change()
    moving = outer
  }

  func scrollToEnd(animated: Bool) {
    following = true
    guard animated, !UIAccessibility.isReduceMotionEnabled else { return settleAtEnd() }
    UIView.transition(
      with: textView, duration: 0.2, options: [.transitionCrossDissolve, .allowUserInteraction]
    ) { self.settleAtEnd() }
  }

  /// Puts the end of the text at the bottom. Laying out what comes into view can move that end, so
  /// this approaches it until it holds still. Where text was added out of view, TextKit can hold on
  /// to positions that do not add up, and the end is only reached once it drops them.
  private func settleAtEnd() {
    move {
      UIView.performWithoutAnimation {
        for _ in 0..<8 {
          let end = maxOffset
          textView.setContentOffset(CGPoint(x: 0, y: end), animated: false)
          textView.layoutIfNeeded()
          guard let manager = textView.textLayoutManager else { break }
          let viewport = manager.textViewportLayoutController
          viewport.layoutViewport()
          guard abs(maxOffset - end) < 1, abs(textView.contentOffset.y - end) < 1 else { continue }
          let whole = manager.documentRange
          if viewport.viewportRange?.endLocation.compare(whole.endLocation) == .orderedSame { break }
          manager.invalidateLayout(for: whole)
        }
      }
    }
    report()
  }

  /// Where scrolling ends. TextKit only estimates the height of text it has not laid out, and the
  /// text view's content size can lag far behind, so this asks where the last line is.
  private var maxOffset: CGFloat {
    var height = textView.contentSize.height
    if let manager = textView.textLayoutManager {
      manager.enumerateTextLayoutFragments(
        from: manager.documentRange.endLocation, options: [.reverse, .ensuresLayout]
      ) { last in
        let inset = textView.textContainerInset
        height = last.layoutFragmentFrame.maxY + inset.top + inset.bottom
        return false
      }
    }
    return max(0, height + bottomInset - textView.bounds.height)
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
    move { textView.textStorage.setAttributes(attributes, range: all) }
  }

  private func place() {
    if initialOffset > 0 {
      move {
        textView.layoutIfNeeded()
        textView.contentOffset = CGPoint(x: 0, y: min(initialOffset, maxOffset))
      }
    } else if startAtEnd {
      following = live
      settleAtEnd()
    }
  }

  /// What `text` adds after `old`, or nil if it starts differently. Compares bytes, since comparing
  /// characters is slow for megabytes and fails where a page ends inside one, as in a split "\r\n".
  private static func addition(to old: String, in text: String) -> String? {
    var old = old
    var text = text
    let length = old.utf8.count
    guard text.utf8.count >= length else { return nil }
    let continues = old.withUTF8 { old in
      text.withUTF8 { text in length == 0 || memcmp(old.baseAddress!, text.baseAddress!, length) == 0 }
    }
    return continues ? String(decoding: text.utf8.dropFirst(length), as: UTF8.self) : nil
  }

  private func show(from old: String) {
    let storage = textView.textStorage
    if let added = Self.addition(to: old, in: text) {
      if added.isEmpty { return }
      move { storage.append(NSAttributedString(string: added, attributes: attributes)) }
    } else {
      move {
        let offset = textView.contentOffset
        storage.setAttributedString(NSAttributedString(string: text, attributes: attributes))
        guard laidOut else { return }
        textView.layoutIfNeeded()
        textView.contentOffset = CGPoint(x: 0, y: min(offset.y, maxOffset))
      }
    }
    if laidOut, following { scrollToEnd(animated: false) }
    reported = nil
    setNeedsLayout()
  }

  func scrollViewDidScroll(_ scrollView: UIScrollView) {
    if !moving {
      following = live && scrollView.contentOffset.y >= maxOffset - Self.edgeTolerance
    }
    report()
  }

  func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
    if !decelerate { report(settled: true) }
  }

  func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { report(settled: true) }

  func scrollViewDidScrollToTop(_ scrollView: UIScrollView) { report(settled: true) }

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
