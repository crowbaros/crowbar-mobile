import UIKit

func crowbarMenu(
  title: String,
  items: [[String: Any]],
  onSelect: @escaping (String) -> Void
) -> UIMenu? {
  var elements: [UIMenuElement] = []
  var currentSection: String?
  var sectionActions: [UIAction] = []

  func flushSection() {
    guard let section = currentSection, !sectionActions.isEmpty else { return }
    let title = section == "_divider" ? "" : section
    elements.append(UIMenu(title: title, options: .displayInline, children: sectionActions))
    currentSection = nil
    sectionActions = []
  }

  for item in items {
    guard let action = crowbarMenuAction(item, onSelect: onSelect) else { continue }
    let section = (item["section"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
    if let section, !section.isEmpty {
      if currentSection != section {
        flushSection()
        currentSection = section
      }
      sectionActions.append(action)
    } else {
      flushSection()
      elements.append(action)
    }
  }
  flushSection()

  return elements.isEmpty ? nil : UIMenu(title: title, children: elements)
}

private func crowbarMenuAction(
  _ item: [String: Any],
  onSelect: @escaping (String) -> Void
) -> UIAction? {
  guard let id = item["id"] as? String, let title = item["title"] as? String else { return nil }
  let iconName = item["icon"] as? String

  var attributes: UIMenuElement.Attributes = []
  if item["destructive"] as? Bool ?? false { attributes.insert(.destructive) }
  if item["disabled"] as? Bool ?? false { attributes.insert(.disabled) }

  let image = iconName.flatMap { name -> UIImage? in
    guard !name.isEmpty else { return nil }
    return UIImage(systemName: name)
  }

  return UIAction(
    title: title,
    subtitle: item["subtitle"] as? String,
    image: image,
    attributes: attributes,
    state: item["selected"] as? Bool ?? false ? .on : .off
  ) { _ in
    onSelect(id)
  }
}
