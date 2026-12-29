import UIKit

final class CrowbarComposerTextView: UITextView {
  var onSubmit: (() -> Void)?
  var returnSubmits = false

  init() {
    super.init(frame: .zero, textContainer: nil)
    // Paste and drop both ask this first. Only text can be sent for now.
    pasteConfiguration = UIPasteConfiguration(forAccepting: NSString.self)
    addGestureRecognizer(BackGestureBlocker(textView: self))
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

  /// UIKit asks for these only for a hardware keyboard, so the software Return is always a new line.
  override var keyCommands: [UIKeyCommand]? {
    let inherited = super.keyCommands ?? []
    // While an input method is composing, Return belongs to it.
    guard isEditable, markedTextRange == nil else { return inherited }
    var commands = [command("Send", [.command], #selector(submit))]
    if returnSubmits {
      commands.append(command("Send", [], #selector(submit)))
      commands.append(command("New Line", [.shift], #selector(insertLine)))
    }
    return inherited + commands
  }

  private func command(
    _ title: String, _ modifiers: UIKeyModifierFlags, _ action: Selector
  ) -> UIKeyCommand {
    let command = UIKeyCommand(input: "\r", modifierFlags: modifiers, action: action)
    command.discoverabilityTitle = title
    command.wantsPriorityOverSystemBehavior = true
    return command
  }

  @objc private func submit() { onSubmit?() }

  @objc private func insertLine() { insertText("\n") }
}

/// While the text has focus, a drag that starts in it selects text or moves the caret. Every pan of
/// a view around it, such as both of the navigation controller's back swipes, waits for this one to
/// fail, and it doesn't. A scroll view around it still scrolls.
private final class BackGestureBlocker: UIPanGestureRecognizer, UIGestureRecognizerDelegate {
  private weak var textView: UITextView?

  init(textView: UITextView) {
    self.textView = textView
    super.init(target: nil, action: nil)
    cancelsTouchesInView = false
    delaysTouchesEnded = false
    delegate = self
  }

  override func shouldBeRequiredToFail(by other: UIGestureRecognizer) -> Bool {
    guard other is UIPanGestureRecognizer, let textView, textView.isFirstResponder,
      let around = other.view, !(around is UIScrollView)
    else { return false }
    return around !== textView && textView.isDescendant(of: around)
  }

  func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
    textView?.isFirstResponder == true
  }

  func gestureRecognizer(
    _ recognizer: UIGestureRecognizer,
    shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
  ) -> Bool { true }
}
