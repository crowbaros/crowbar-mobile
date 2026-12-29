// Prints how the app's patched Markdown parser reads stdin: one line per block, list item or code block.
#include "MD4CParser.hpp"
#include <iostream>
#include <iterator>

using namespace Markdown;

static std::string text(const MarkdownASTNode &node) {
  std::string all = node.content;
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

int main() {
  std::string markdown{std::istreambuf_iterator<char>(std::cin), {}};
  MD4CParser parser;
  for (const auto &block : parser.parse(markdown)->children) {
    if (block->type == NodeType::OrderedList || block->type == NodeType::UnorderedList) {
      auto start = block->attributes.find("start");
      int number = start == block->attributes.end() ? 1 : std::stoi(start->second);
      for (const auto &item : block->children)
        std::cout << (block->type == NodeType::OrderedList ? std::to_string(number++) + ". " : "- ")
                  << escaped(text(*item)) << "\n";
    } else {
      std::cout << (block->type == NodeType::CodeBlock ? "code: " : "") << escaped(text(*block)) << "\n";
    }
  }
}
