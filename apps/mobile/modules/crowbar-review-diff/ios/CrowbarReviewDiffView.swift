import ExpoModulesCore
import UIKit

struct DiffPlace: Equatable {
  let key: String
  /// -1 is the file's header.
  let row: Int
  /// How far the row has gone past the header above it.
  let offset: CGFloat
}

struct DiffJump: Equatable {
  let key: String
  let id: Int
}

private final class DiffSection {
  let file: DiffFile
  let document: DiffDocument?
  let layout: DiffLayout?
  let header: CGFloat
  private let note: CGFloat
  private let lines: [UInt16]

  init(_ file: DiffFile, _ metrics: DiffMetrics, reusing old: DiffSection?) {
    self.file = file
    document =
      old?.document?.id == file.document
      ? old?.document : file.document.flatMap { DiffStore.shared[$0] }
    header = DiffHeaderControl.height(file, metrics)
    note = file.note.map { DiffNoteCell.height($0, action: file.action != nil, metrics) } ?? 0
    guard let document else {
      layout = nil
      lines = []
      return
    }
    if let old, old.document === document, let known = old.layout, known.metrics == metrics {
      layout = known
      lines = old.lines
      return
    }
    let layout = DiffLayout(metrics, digits: document.digits)
    self.layout = layout
    lines = document.rows.indices.map { UInt16(clamping: layout.lineCount(document, $0)) }
  }

  var documentRows: Int { document?.rows.count ?? 0 }

  var rowCount: Int { file.folded ? 0 : documentRows + (file.note == nil ? 0 : 1) }

  func height(_ row: Int) -> CGFloat {
    guard row < documentRows, let document, let layout else { return note }
    return layout.height(document.rows[row].kind, lines: Int(lines[row]))
  }
}

/// A finger on a file's header or a button can still start to scroll.
private final class DiffTableView: UITableView {
  override func touchesShouldCancel(in view: UIView) -> Bool { true }
}

/// The files of one turn, one section each. All heights are known before a row is shown, so nothing that loads,
/// folds or changes size moves what the reader is looking at.
final class CrowbarReviewDiffView: ExpoView, UITableViewDataSource, UITableViewDelegate,
  UIGestureRecognizerDelegate, UIEditMenuInteractionDelegate
{
  let onVisible = EventDispatcher()
  let onPlace = EventDispatcher()
  let onToggleFile = EventDispatcher()
  let onRetry = EventDispatcher()
  let onCopyLines = EventDispatcher()
  let onCopyPath = EventDispatcher()
  let onCopyDiff = EventDispatcher()

  var files: [DiffFile] = []
  var colors = DiffColors()
  var start: DiffPlace?
  var jump: DiffJump?
  var footnote = ""
  var bottomInset: CGFloat = 0

  /// JS colors 120 rows below those it hears of, so it hears again well before they run out.
  private static let reach = 32

  private let table = DiffTableView(frame: .zero, style: .plain)
  private let footer = UILabel()
  private lazy var editMenu = UIEditMenuInteraction(delegate: self)
  private lazy var press = UILongPressGestureRecognizer(target: self, action: #selector(pressed))
  /// What the table shows. `files` can be ahead of it while the reader scrolls.
  private var sections: [DiffSection] = []
  private var metrics: DiffMetrics?
  private var shownColors: DiffColors?
  private var shownFootnote: String?
  private var handledJump: Int?
  /// Where the reader was put. It holds while files above it load, until they scroll by themselves.
  private var pinned: DiffPlace?
  /// Set while this view moves the content itself. Every other scroll is the reader's.
  private var moving = false
  private var behind = false
  private var reported: [Int: ClosedRange<Int>] = [:]
  private var reporting = false
  private var selection: (section: Int, anchor: Int, head: Int)?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    table.dataSource = self
    table.delegate = self
    table.register(DiffRowCell.self, forCellReuseIdentifier: DiffRowCell.reuse)
    table.register(DiffNoteCell.self, forCellReuseIdentifier: DiffNoteCell.reuse)
    table.register(DiffHeaderView.self, forHeaderFooterViewReuseIdentifier: DiffHeaderView.reuse)
    table.estimatedRowHeight = 0
    table.estimatedSectionHeaderHeight = 0
    table.estimatedSectionFooterHeight = 0
    table.sectionFooterHeight = 0
    table.sectionHeaderTopPadding = 0
    table.separatorStyle = .none
    table.allowsSelection = false
    table.contentInsetAdjustmentBehavior = .never
    table.insetsContentViewsToSafeArea = false
    table.alwaysBounceVertical = true
    footer.numberOfLines = 0
    press.delegate = self
    table.addGestureRecognizer(press)
    addInteraction(editMenu)
    addSubview(table)
    registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) {
      (view: CrowbarReviewDiffView, _: UITraitCollection) in view.setNeedsLayout()
    }
  }

  // MARK: Updating without moving the text

  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard bounds.width > 0, bounds.height > 0 else { return }
    let place = anchor
    let resized = table.frame != bounds
    // Taller for a moment, as while a window turns, the list can't scroll as far. That must not become the place.
    if resized { pinned = place }
    move { table.frame = bounds }
    if !sync(keeping: place), resized { restore(place) }
  }

  func sync() {
    guard bounds.width > 0, bounds.height > 0 else { return }
    sync(keeping: anchor)
  }

  private var anchor: DiffPlace? { metrics == nil ? nil : pinned ?? currentPlace }

  private func move(_ change: () -> Void) {
    let outer = moving
    moving = true
    UIView.performWithoutAnimation(change)
    moving = outer
  }

  @discardableResult
  private func sync(keeping place: DiffPlace?) -> Bool {
    let next = DiffMetrics(
      width: bounds.width, insets: UIEdgeInsets(top: 0, left: safeAreaInsets.left, bottom: 0, right: safeAreaInsets.right),
      traits: traitCollection)
    if table.contentInset.bottom != bottomInset {
      move { table.contentInset.bottom = bottomInset }
      table.verticalScrollIndicatorInsets.bottom = bottomInset
    }
    let opening = metrics == nil
    let restyled = opening || next != metrics || shownColors != colors || shownFootnote != footnote
    let jumping = jump.map { jump in
      jump.id != handledJump && files.contains { $0.key == jump.key }
    } ?? false
    behind = files != sections.map(\.file)
    guard restyled || jumping || behind else { return false }
    // Setting the content's place ends a fling, so what is out of sight waits for its end.
    if !restyled, !jumping, table.isDragging || table.isDecelerating, !changesVisible { return false }

    var target = place
    if opening { target = start }
    if jumping, !opening || start == nil, let jump { target = DiffPlace(key: jump.key, row: -1, offset: 0) }
    if opening || jumping { pinned = target }
    handledJump = jump?.id ?? handledJump
    if jumping, !opening, !UIAccessibility.isReduceMotionEnabled {
      UIView.transition(
        with: table, duration: 0.2, options: [.transitionCrossDissolve, .allowUserInteraction]
      ) { self.apply(next, target) }
    } else {
      apply(next, target)
    }
    if opening || jumping { reportPlace() }
    return true
  }

  private var changesVisible: Bool {
    let old = sections.map(\.file)
    guard old.map(\.key) == files.map(\.key) else { return true }
    return visibleSections.contains { old[$0] != files[$0] }
  }

  private var visibleSections: [Int] {
    let window = table.bounds
    return sections.indices.filter { table.rect(forSection: $0).intersects(window) }
  }

  private func apply(_ next: DiffMetrics, _ place: DiffPlace?) {
    let known = Dictionary(sections.map { ($0.file.key, $0) }, uniquingKeysWith: { first, _ in first })
    let picked = selection.map { sections[$0.section].file }
    sections = files.map { DiffSection($0, next, reusing: known[$0.key]) }
    for section in sections { section.document?.views.add(self) }
    metrics = next
    shownColors = colors
    shownFootnote = footnote
    behind = false
    if let picked, selection.map({ sections.indices.contains($0.section) && sections[$0.section].file == picked }) != true {
      clearSelection()
    }
    table.backgroundColor = colors.canvas
    move {
      layOutFooter(next)
      table.reloadData()
      table.layoutIfNeeded()
    }
    restore(place)
    reported = [:]
    reportVisible()
  }

  private func layOutFooter(_ metrics: DiffMetrics) {
    footer.text = footnote
    footer.font = metrics.label
    footer.textColor = colors.muted
    let x = metrics.left + 16
    let width = max(80, metrics.width - x - metrics.right - 16)
    let height = ceil(footer.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height)
    let box = UIView(frame: CGRect(x: 0, y: 0, width: metrics.width, height: height + 40))
    footer.frame = CGRect(x: x, y: 20, width: width, height: height)
    box.addSubview(footer)
    table.tableFooterView = box
  }

  // MARK: The reader's place

  /// The row right below the header that stands at the top.
  private var currentPlace: DiffPlace? {
    let y = table.contentOffset.y
    guard let index = sections.indices.first(where: { table.rect(forSection: $0).maxY > y }) else {
      return nil
    }
    let section = sections[index]
    let box = table.rect(forSection: index)
    let reading = min(y + section.header, box.maxY - 0.5)
    guard y > box.minY, section.rowCount > 0,
      let path = table.indexPathForRow(at: CGPoint(x: 1, y: reading)), path.section == index
    else { return DiffPlace(key: section.file.key, row: -1, offset: y - box.minY) }
    return DiffPlace(
      key: section.file.key, row: path.row, offset: y + section.header - table.rectForRow(at: path).minY)
  }

  /// How far to scroll to be at a place, even if the list is too short for it.
  private func position(of place: DiffPlace?) -> CGFloat {
    guard let place, let index = sections.firstIndex(where: { $0.file.key == place.key }) else { return 0 }
    let section = sections[index]
    guard place.row >= 0, place.row < section.rowCount else {
      return table.rect(forSection: index).minY + (place.row < 0 ? min(place.offset, section.header) : 0)
    }
    let row = table.rectForRow(at: IndexPath(row: place.row, section: index))
    return row.minY - section.header + min(place.offset, row.height)
  }

  private var end: CGFloat {
    max(0, table.contentSize.height + table.contentInset.bottom - table.bounds.height)
  }

  private func restore(_ place: DiffPlace?) {
    let offset = CGPoint(x: 0, y: min(max(0, position(of: place)), end))
    guard abs(table.contentOffset.y - offset.y) > 0.1 else { return }
    move {
      table.setContentOffset(offset, animated: false)
      table.layoutIfNeeded()
    }
  }

  private func reportPlace() {
    guard let place = pinned ?? currentPlace else { return }
    onPlace(["key": place.key, "row": place.row, "offset": Double(place.offset)])
  }

  // MARK: What JS colors and reads first

  private func noteVisible(_ path: IndexPath) {
    if let known = reported[path.section], known.contains(path.row) { return }
    guard !reporting else { return }
    reporting = true
    // Several rows can come in one pass.
    DispatchQueue.main.async { [weak self] in
      self?.reporting = false
      self?.reportVisible()
    }
  }

  private func reportVisible() {
    var ranges: [Int: ClosedRange<Int>] = [:]
    for path in table.indexPathsForVisibleRows ?? [] {
      let known = ranges[path.section] ?? path.row...path.row
      ranges[path.section] = min(known.lowerBound, path.row)...max(known.upperBound, path.row)
    }
    guard !ranges.isEmpty else { return }
    reported = ranges.mapValues { ($0.lowerBound - Self.reach)...($0.upperBound + Self.reach) }
    onVisible([
      "files": ranges.sorted { $0.key < $1.key }.compactMap { index, rows -> [String: Any]? in
        guard sections.indices.contains(index) else { return nil }
        let section = sections[index]
        return [
          "key": section.file.key, "first": rows.lowerBound,
          "last": min(rows.upperBound, section.documentRows - 1),
        ]
      }
    ])
  }

  /// Called on the main thread once rows got their colors.
  func redraw(_ document: DiffDocument, _ rows: Set<Int>) {
    for case let cell as DiffRowCell in table.visibleCells
    where cell.document === document && rows.contains(cell.index) { cell.redraw() }
  }

  // MARK: Table

  func numberOfSections(in tableView: UITableView) -> Int { sections.count }

  func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int {
    sections[section].rowCount
  }

  func tableView(_ tableView: UITableView, heightForRowAt indexPath: IndexPath) -> CGFloat {
    sections[indexPath.section].height(indexPath.row)
  }

  func tableView(_ tableView: UITableView, heightForHeaderInSection section: Int) -> CGFloat {
    sections[section].header
  }

  func tableView(_ tableView: UITableView, viewForHeaderInSection index: Int) -> UIView? {
    guard let metrics,
      let view = tableView.dequeueReusableHeaderFooterView(withIdentifier: DiffHeaderView.reuse)
        as? DiffHeaderView
    else { return nil }
    let key = sections[index].file.key
    view.control.show(sections[index].file, metrics, colors)
    view.control.onToggle = { [weak self] in self?.onToggleFile(["key": key]) }
    view.control.onCopyPath = { [weak self] in self?.onCopyPath(["key": key]) }
    view.control.onCopyDiff = { [weak self] in self?.onCopyDiff(["key": key]) }
    return view
  }

  func tableView(_ tableView: UITableView, cellForRowAt path: IndexPath) -> UITableViewCell {
    let section = sections[path.section]
    guard path.row < section.documentRows, let document = section.document, let layout = section.layout
    else {
      let cell = tableView.dequeueReusableCell(withIdentifier: DiffNoteCell.reuse, for: path)
      if let cell = cell as? DiffNoteCell, let metrics {
        cell.show(section.file.note ?? "", action: section.file.action, metrics, colors)
        cell.onAction = { [weak self] in self?.onRetry([:]) }
      }
      return cell
    }
    let cell = tableView.dequeueReusableCell(withIdentifier: DiffRowCell.reuse, for: path)
    if let cell = cell as? DiffRowCell {
      cell.show(document, path.row, layout, colors, selected: isPicked(path))
      let key = section.file.key
      cell.onCopy = { [weak self] in
        self?.onCopyLines(["key": key, "first": path.row, "last": path.row])
      }
    }
    return cell
  }

  func tableView(_ tableView: UITableView, willDisplay cell: UITableViewCell, forRowAt path: IndexPath) {
    (cell as? DiffRowCell)?.redrawIfPainted()
    noteVisible(path)
  }

  // MARK: Scrolling

  func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
    pinned = nil
    clearSelection()
  }

  func scrollViewDidScroll(_ scrollView: UIScrollView) {
    guard !moving else { return }
    // UIKit also pulls the content along when its end comes closer.
    let pulled = !table.isDragging && !table.isDecelerating && abs(table.contentOffset.y - end) < 1
    if !pulled || position(of: pinned) < end { pinned = nil }
    if behind, changesVisible { sync() }
  }

  func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) {
    if !decelerate { rest() }
  }

  func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { rest() }

  func scrollViewDidScrollToTop(_ scrollView: UIScrollView) { rest() }

  func scrollViewDidEndScrollingAnimation(_ scrollView: UIScrollView) { rest() }

  private func rest() {
    // UIKit still counts itself as scrolling while it tells of the end.
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      if behind { sync() }
      if !table.isDragging, !table.isDecelerating { reportPlace() }
    }
  }

  // MARK: Selecting lines

  override func gestureRecognizerShouldBegin(_ gesture: UIGestureRecognizer) -> Bool {
    guard gesture is UILongPressGestureRecognizer, gesture.view === table else {
      return super.gestureRecognizerShouldBegin(gesture)
    }
    return codeRow(at: gesture.location(in: table)) != nil
  }

  private func codeRow(at point: CGPoint) -> IndexPath? {
    guard let path = table.indexPathForRow(at: point), table.cellForRow(at: path) is DiffRowCell,
      let document = sections[path.section].document, document.rows[path.row].kind.isCode,
      let place = currentPlace,
      let top = sections.first(where: { $0.file.key == place.key }),
      point.y - table.contentOffset.y > (place.row >= 0 ? top.header : 0)
    else { return nil }
    return path
  }

  @objc private func pressed(_ gesture: UILongPressGestureRecognizer) {
    switch gesture.state {
    case .began:
      guard let path = codeRow(at: gesture.location(in: table)) else { return }
      editMenu.dismissMenu()
      selection = (path.section, path.row, path.row)
      UISelectionFeedbackGenerator().selectionChanged()
    case .changed:
      guard let selection, let path = codeRow(at: gesture.location(in: table)),
        path.section == selection.section, path.row != selection.head
      else { return }
      self.selection?.head = path.row
    case .ended:
      guard selection != nil else { return }
      editMenu.presentEditMenu(
        with: UIEditMenuConfiguration(identifier: nil, sourcePoint: gesture.location(in: self)))
      return
    default:
      selection = nil
    }
    showSelection()
  }

  /// Whole lines, also those that take several rows.
  private var pickedRows: (section: Int, rows: ClosedRange<Int>)? {
    guard let selection, let document = sections[selection.section].document else { return nil }
    var first = min(selection.anchor, selection.head)
    var last = max(selection.anchor, selection.head)
    guard document.rows.indices.contains(last) else { return nil }
    while first > 0, document.rows[first].continues { first -= 1 }
    while last + 1 < document.rows.count, document.rows[last + 1].continues { last += 1 }
    return (selection.section, first...last)
  }

  private func isPicked(_ path: IndexPath) -> Bool {
    guard let picked = pickedRows else { return false }
    return picked.section == path.section && picked.rows.contains(path.row)
  }

  private func showSelection() {
    let picked = pickedRows
    for case let cell as DiffRowCell in table.visibleCells {
      guard let path = table.indexPath(for: cell) else { continue }
      cell.pick(picked.map { $0.section == path.section && $0.rows.contains(path.row) } ?? false)
    }
  }

  private func clearSelection() {
    guard selection != nil else { return }
    selection = nil
    editMenu.dismissMenu()
    showSelection()
  }

  func editMenuInteraction(
    _ interaction: UIEditMenuInteraction, menuFor configuration: UIEditMenuConfiguration,
    suggestedActions: [UIMenuElement]
  ) -> UIMenu? {
    guard let picked = pickedRows else { return nil }
    let key = sections[picked.section].file.key
    return UIMenu(children: [
      UIAction(title: "Copy") { [weak self] _ in
        self?.onCopyLines([
          "key": key, "first": picked.rows.lowerBound, "last": picked.rows.upperBound,
        ])
      }
    ])
  }

  func editMenuInteraction(
    _ interaction: UIEditMenuInteraction, targetRectFor configuration: UIEditMenuConfiguration
  ) -> CGRect {
    guard let picked = pickedRows else { return .null }
    let first = table.rectForRow(at: IndexPath(row: picked.rows.lowerBound, section: picked.section))
    let last = table.rectForRow(at: IndexPath(row: picked.rows.upperBound, section: picked.section))
    return convert(first.union(last), from: table).intersection(bounds)
  }

  func editMenuInteraction(
    _ interaction: UIEditMenuInteraction, willDismissMenuFor configuration: UIEditMenuConfiguration,
    animator: any UIEditMenuInteractionAnimating
  ) {
    // The next selection can have begun already.
    guard press.state != .began, press.state != .changed else { return }
    selection = nil
    showSelection()
  }
}
