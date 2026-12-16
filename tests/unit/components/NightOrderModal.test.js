import { describe, it, expect } from "vitest";
import { mount } from "@vue/test-utils";
import NightOrderModal from "@/components/modals/NightOrderModal.vue";
import { createTestStore } from "../../helpers/store";

describe("NightOrderModal: malicious night reminders (#2)", () => {
  it("renders reminder text from a custom role as text, not markup", () => {
    const store = createTestStore();
    store.commit("toggleModal", "nightOrder");
    const evil = {
      id: "evil",
      name: "Evil",
      team: "townsfolk",
      firstNight: 1,
      firstNightReminder:
        '<img src=x onerror="alert(1)"><script>alert(2)</script> *bold*',
      players: [],
    };
    const wrapper = mount(NightOrderModal, {
      store,
      stubs: {
        "font-awesome-icon": true,
        Modal: { template: "<div><slot/></div>" },
      },
      computed: {
        roles: () => new Map([["evil", evil]]),
        rolesFirstNight: () => [evil],
        rolesOtherNight: () => [],
      },
    });
    const reminder = wrapper.find(".first .reminder");
    expect(reminder.exists()).toBe(true);
    expect(reminder.find("img").exists()).toBe(false);
    expect(reminder.find("script").exists()).toBe(false);
    expect(reminder.find("b").text()).toBe("bold");
    expect(reminder.text()).toContain("<img src=x");
  });
});
