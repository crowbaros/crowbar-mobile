// Prints how the app's patched Markdown parser reads stdin: one line per block, list item, table row or code block,
// after the quotes around it.
#include "MD4CParser.hpp"
#include <iostream>
#include <iterator>

using namespace Markdown;

static std::string text(const MarkdownASTNode &node) {
  std::string all = node.type == NodeType::LineBreak ? "\n" : node.content;
  for (const auto &child : node.children)
    all += text(*child);
  return all;
}

static std::string escaped(const std::string &raw) {
  std::string out;
  for (char c : raw)
    out += c == '\n' ? "\\n" : c == '\t' ? "\\t" : std::string(1, c);
  return out;
}

static void print(const MarkdownASTNode &parent, const std::string &quotes) {
  int number = 1;
  if (auto start = parent.attributes.find("start"); start != parent.attributes.end())
    number = std::stoi(start->second);
  for (const auto &block : parent.children) {
    switch (block->type) {
      case NodeType::Blockquote:
      case NodeType::Admonition:
        print(*block, quotes + "> ");
        break;
      case NodeType::OrderedList:
      case NodeType::UnorderedList:
      case NodeType::Table:
      case NodeType::TableHead:
      case NodeType::TableBody:
        print(*block, quotes);
        break;
      case NodeType::ListItem:
        std::cout << quotes << (parent.type == NodeType::OrderedList ? std::to_string(number++) + ". " : "- ")
                  << escaped(text(*block)) << "\n";
        break;
      case NodeType::TableRow:
        std::cout << quotes << "|";
        for (const auto &cell : block->children)
          std::cout << " " << escaped(text(*cell)) << " |";
        std::cout << "\n";
        break;
      default:
        std::cout << quotes << (block->type == NodeType::CodeBlock ? "code: " : "") << escaped(text(*block)) << "\n";
    }
  }
}

int main() {
  std::string markdown{std::istreambuf_iterator<char>(std::cin), {}};
  MD4CParser parser;
  print(*parser.parse(markdown), "");
}
