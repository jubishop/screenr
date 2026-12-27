import ScreenrKit
import SwiftUI

// TMDB's user score, then a text link to the title's Rotten Tomatoes page,
// which opens in the browser and goes beneath the score when the line is too
// narrow for both. Nothing shows without either.
struct TitleScoreLine: View {
  let score: TMDBScore?
  let rottenTomatoes: URL?

  var body: some View {
    if score != nil || rottenTomatoes != nil {
      FlowLayout(spacing: 12) {
        if let score {
          TMDBScoreBadge(score: score)
        }
        if let rottenTomatoes {
          InlineTextAction(words: "Rotten Tomatoes") {
            Link("Rotten Tomatoes", destination: rottenTomatoes)
          }
        }
      }
    }
  }
}

// TMDB's user score: the unmodified TMDB logo, about as tall as the capitals
// beside it, then a percentage such as 73%.
private struct TMDBScoreBadge: View {
  let score: TMDBScore
  @ScaledMetric(relativeTo: .subheadline) private var logoHeight = 10.5

  var body: some View {
    HStack(spacing: 5) {
      Image("TMDBLogo", label: Text("TMDB"))
        .resizable()
        .scaledToFit()
        .frame(height: logoHeight)
      Text(score.text)
        .font(.subheadline.weight(.semibold))
    }
  }
}
