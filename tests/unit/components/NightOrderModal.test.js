import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import NightOrderModal from "@/components/modals/NightOrderModal.vue";
import { createTestStore } from "../../helpers/store";

describe("NightOrderModal: malicious night reminders (#2)", () => {
  it("renders reminder text from a custom role as text, not markup", () => {
    const store = createTestStore();
    store.commit("toggleModal", "nightOrder");
    store.commit("setEdition", { id: "custom", name: "Custom" });
    store.commit("setCustomRoles", [
      {
        id: "evil",
        name: "Evil",
        team: "townsfolk",
        ability: "Be evil.",
        firstNight: 1,
        firstNightReminder:
          '<img src=x onerror="alert(1)"><script>alert(2)</script> *bold*',
      },
    ]);
    const wrapper = mount(NightOrderModal, {
      global: {
        plugins: [store],
        stubs: {
          "font-awesome-icon": true,
          Modal: { template: "<div><slot/></div>" },
        },
      },
    });
    const reminder = wrapper.find(".first .townsfolk .reminder");
    expect(reminder.exists()).toBe(true);
    expect(reminder.find("img").exists()).toBe(false);
    expect(reminder.find("script").exists()).toBe(false);
    expect(reminder.find("b").text()).toBe("bold");
    expect(reminder.text()).toContain("<img src=x");
  });
});
