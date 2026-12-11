import ScreenrKit
import SwiftUI

// My services in search results and both lists.
struct FindServicesSection: View {
  @Bindable var find: FindModel
  let page: SearchScreen?

  var body: some View {
    // The saved services come with the screen, so the filter waits for it.
    MyServicesSection(
      filter: $find.serviceFilter,
      countsFreeServices: find.countsFreeServices,
      disabled: page == nil && find.serviceFilter == .allServices
    ) {
      if find.serviceFilter == .myServices, page == nil {
        Text(FindWording.servicesUnavailable)
          .font(.footnote)
      }
      if let notice = find.unknownViewingNotice(page) {
        Text(notice)
          .font(.footnote)
      }
    }
  }
}
