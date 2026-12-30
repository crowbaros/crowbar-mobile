import ExpoModulesCore
import GameController
import UIKit

/// The composer's text. It sizes itself to the text, from one line up to `heightLimit`, and then scrolls.
///
/// The text here is always ahead of the app's copy, so every edit is counted and a value from the app
/// counts only once it has seen the latest edit. An echo of the text is never written back: that would
/// end dictation or an input method's composition and forget the undo history.
final class CrowbarComposerEditorView: ExpoView, UITextViewDelegate {
  let onEdit = EventDispatcher()
  let onCaret = EventDispatcher()
  let onMenuKey = EventDispatcher()
  let onEditorFocus = EventDispatcher()
  let onEditorBlur = EventDispatcher()
  let onEditorSubmit = EventDispatcher()
  let onEditorFiles = EventDispatcher()

  private static let insets = UIEdgeInsets(top: 12, left: 8, bottom: 12, right: 8)
  private static let minHeight: CGFloat = 44

  private let textView = CrowbarComposerTextView()
  private let placeholderLabel = UILabel()
  private var edits = 0
  private var height: CGFloat = 0
  private var reported: Caret?
  private var caretWaits = false

  private struct Caret: Equatable {
    let at: Int
    let count: Int
  }

  var text = ""
  var editCount = 0
  /// Not `maxHeight`, which React Native would also apply to the view itself, even below one line.
  var heightLimit: CGFloat = .infinity { didSet { if heightLimit != oldValue { setNeedsLayout() } } }
  var placeholder = "" { didSet { showPlaceholder() } }
  var label = "" { didSet { textView.accessibilityLabel = label } }
  var placeholderColor: UIColor = .placeholderText {
    didSet { placeholderLabel.textColor = placeholderColor }
  }
  var caretColor: UIColor = .tintColor { didSet { textView.tintColor = caretColor } }
  var textColor: UIColor = .label { didSet { if textColor != oldValue { restyle() } } }
  var editable = true {
    didSet {
      guard editable != oldValue else { return }
      textView.isEditable = editable
      reportCaret()
    }
  }
  var returnSubmits = false { didSet { textView.returnSubmits = returnSubmits } }
  var menuKeys: [String] = [] { didSet { textView.menuKeys = Set(menuKeys) } }
  var takesFiles = false {
    didSet {
      guard takesFiles != oldValue else { return }
      textView.onImages =
        takesFiles
        ? { [weak self] in self?.onEditorFiles(["batch": AttachmentInbox.shared.put(arriving: $0)]) }
        : nil
    }
  }

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    textView.delegate = self
    textView.backgroundColor = .clear
    textView.textContainerInset = Self.insets
    textView.textContainer.lineFragmentPadding = 0
    textView.contentInsetAdjustmentBehavior = .never
    textView.onSubmit = { [weak self] in self?.onEditorSubmit() }
    textView.onMenuKey = { [weak self] key in self?.onMenuKey(["key": key]) }
    // The framework finds keyboards only from its first use on.
    _ = hasHardwareKeyboard
    // A nearby bar's scroll edge effect would draw over the text.
    for edge in [
      textView.topEdgeEffect, textView.leftEdgeEffect, textView.bottomEdgeEffect,
      textView.rightEdgeEffect,
    ] { edge.isHidden = true }
    addSubview(textView)
    placeholderLabel.numberOfLines = 1
    placeholderLabel.isAccessibilityElement = false
    addSubview(placeholderLabel)
    registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) {
      (view: CrowbarComposerEditorView, _: UITraitCollection) in view.restyle()
    }
    restyle()
  }

  /// How React Native takes focus from a text input, such as for a tap beside it.
  @objc(handleCommand:args:) func handleCommand(_ name: NSString, args: NSArray) {
    if name == "blur" { textView.resignFirstResponder() }
  }

  func applyProps() {
    guard editCount >= edits else { return }
    // A view that was mounted again continues the count its predecessor reached.
    edits = editCount
    guard !(textView.text as NSString).isEqual(to: text) else { return }
    // Not an echo, so the app means it, such as an empty draft after sending.
    // UIKit reports the end of a composition as an edit, which would bring a sent draft back.
    textView.delegate = nil
    textView.unmarkText()
    textView.attributedText = NSAttributedString(string: text, attributes: attributes)
    textView.typingAttributes = attributes
    textView.delegate = self
    // Until then UIKit measures the text without the empty line after a final line break.
    textView.layoutIfNeeded()
    changed()
    // The count stays the same, so what was reported can look the same and mean the old text.
    reported = nil
    reportCaret()
  }

  private var attributes: [NSAttributedString.Key: Any] {
    let metrics = UIFontMetrics(forTextStyle: .body)
    let paragraph = NSMutableParagraphStyle()
    paragraph.lineSpacing = metrics.scaledValue(for: 3, compatibleWith: traitCollection)
    return [
      .font: metrics.scaledFont(for: .systemFont(ofSize: 16), compatibleWith: traitCollection),
      .foregroundColor: textColor,
      .paragraphStyle: paragraph,
    ]
  }

  private func restyle() {
    let storage = textView.textStorage
    storage.addAttributes(attributes, range: NSRange(location: 0, length: storage.length))
    textView.typingAttributes = attributes
    placeholderLabel.font = attributes[.font] as? UIFont
    setNeedsLayout()
  }

  private func changed() {
    showPlaceholder()
    fit()
  }

  private func showPlaceholder() {
    let empty = textView.textStorage.length == 0
    placeholderLabel.text = placeholder
    placeholderLabel.isHidden = !empty
    textView.accessibilityHint = empty ? placeholder : nil
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    fit()
    let insets = Self.insets
    placeholderLabel.frame = CGRect(
      x: insets.left, y: insets.top, width: max(0, bounds.width - insets.left - insets.right),
      height: placeholderLabel.font.lineHeight)
  }

  private func fit() {
    guard bounds.width > 0 else { return }
    if textView.frame.width != bounds.width { textView.frame.size.width = bounds.width }
    let room = max(heightLimit, Self.minHeight, oneLine)
    let natural = max(Self.minHeight, textHeight(upTo: room))
    let next = min(natural, room)
    // Ahead of the layout that `setStyleSize` asks for, or the text would scroll up until it comes.
    textView.frame = CGRect(x: 0, y: 0, width: bounds.width, height: next)
    if natural <= next, textView.contentOffset != .zero { textView.contentOffset = .zero }
    if next != height {
      height = next
      setStyleSize(nil, height: NSNumber(value: Double(next)))
    }
  }

  private var oneLine: CGFloat {
    ceil(placeholderLabel.font.lineHeight + Self.insets.top + Self.insets.bottom)
  }

  /// Without an end when the line breaks alone need more than `room`, because measuring every
  /// paragraph of a long draft would take too long for each key.
  private func textHeight(upTo room: CGFloat) -> CGFloat {
    var breaks: CGFloat = 0
    for unit in textView.textStorage.string.utf16 where unit == 10 {
      breaks += 1
      if breaks * placeholderLabel.font.lineHeight > room { return .infinity }
    }
    return ceil(textView.sizeThatFits(CGSize(width: bounds.width, height: .infinity)).height)
  }

  func textViewDidChange(_ textView: UITextView) {
    edits += 1
    changed()
    let now = Caret(at: caret, count: edits)
    reported = now
    onEdit([
      "text": textView.text ?? "", "count": edits, "caret": now.at,
      "hardware": hasHardwareKeyboard,
    ])
  }

  func textViewDidChangeSelection(_ textView: UITextView) { reportCaret() }

  /// UTF-16 units from the start, or -1 without a single place where typing would go on.
  private var caret: Int {
    let selection = textView.selectedRange
    let types = textView.isFirstResponder && textView.isEditable
    return types && textView.markedTextRange == nil && selection.length == 0
      ? selection.location : -1
  }

  private var hasHardwareKeyboard: Bool { GCKeyboard.coalesced != nil }

  /// Waits, because UIKit moves the caret before it tells of the edit that moved it, and `onEdit`
  /// brings that one along with the text.
  private func reportCaret() {
    guard !caretWaits else { return }
    caretWaits = true
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      caretWaits = false
      let now = Caret(at: caret, count: edits)
      guard now != reported else { return }
      reported = now
      onCaret(["count": edits, "caret": now.at, "hardware": hasHardwareKeyboard])
    }
  }

  /// Types over a range of the text that `count` stands for. Going through UIKit's own typing keeps
  /// undo and the caret, which setting the text would lose.
  func replaceText(from: Int, to: Int, with text: String, count: Int) {
    guard editable, count == edits, textView.markedTextRange == nil,
      0 <= from, from <= to, to <= textView.textStorage.length
    else { return }
    textView.selectedRange = NSRange(location: from, length: to - from)
    textView.insertText(text)
  }

  func textViewDidBeginEditing(_ textView: UITextView) {
    onEditorFocus()
    reported = nil
    reportCaret()
  }

  func textViewDidEndEditing(_ textView: UITextView) { onEditorBlur() }
}
