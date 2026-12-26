import CoreFoundation
import Foundation

extension String {
  // The text with a new line at each place where a line could wrap, which in
  // Chinese and Japanese is within a word too.
  var wordPerLine: String {
    let text = self as NSString
    let tokenizer = CFStringTokenizerCreate(
      nil,
      text,
      CFRange(location: 0, length: text.length),
      kCFStringTokenizerUnitLineBreak,
      nil
    )
    var words: [String] = []
    while CFStringTokenizerAdvanceToNextToken(tokenizer) != [] {
      let word = CFStringTokenizerGetCurrentTokenRange(tokenizer)
      words.append(
        text.substring(with: NSRange(location: word.location, length: word.length))
          .trimmingCharacters(in: .whitespacesAndNewlines)
      )
    }
    return words.joined(separator: "\n")
  }
}
