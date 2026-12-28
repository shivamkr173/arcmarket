// Shared account script for dashboard.html, profile.html, and security.html
document.addEventListener("DOMContentLoaded", async function () {
  try {
    const res = await fetch("/api/me");
    if (!res.ok) {
      window.location.href = "log.html";
      return;
    }

    const data = await res.json();
    const user = data.user;
    const fullName = `${user.firstName} ${user.lastName || ""}`.trim();
    const initials = ((user.firstName?.[0] || "") + (user.lastName?.[0] || "")).toUpperCase() || "AM";

    const navName = document.getElementById("nav-name");
    const navEmail = document.getElementById("nav-email");
    const navInitials = document.getElementById("nav-initials");
    if (navName) navName.textContent = fullName;
    if (navEmail) navEmail.textContent = user.email;
    if (navInitials) navInitials.textContent = initials;

    // Keep role-appropriate Overview link for admins/employees visiting profile.html or security.html
    const overviewLink = document.getElementById("sidebar-overview-link");
    if (overviewLink && window.ArcUtils) {
      overviewLink.setAttribute("href", window.ArcUtils.defaultPageForRole(user.role));
    }

    const greeting = document.getElementById("nav-greeting");
    if (greeting) {
      const hour = new Date().getHours();
      const timeGreeting = hour < 12 ? "Good Morning" : hour < 17 ? "Good Afternoon" : "Good Evening";
      greeting.textContent = `${timeGreeting}, ${user.firstName} 👋`;
    }

    // Profile fields
    const fnameInput = document.getElementById("fname");
    const lnameInput = document.getElementById("lname");
    const emailInput = document.getElementById("email");
    const phoneInput = document.getElementById("phone");
    const dobInput = document.getElementById("dob");
    const genderInput = document.getElementById("gender");
    if (fnameInput) fnameInput.value = user.firstName;
    if (lnameInput) lnameInput.value = user.lastName || "";
    if (emailInput) emailInput.value = user.email;
    if (phoneInput) phoneInput.value = user.phone || "";
    if (dobInput) dobInput.value = user.dob || "";
    if (genderInput) genderInput.value = user.gender || "";

    const cityInput = document.getElementById("city");
    const stateInput = document.getElementById("state");
    const pincodeInput = document.getElementById("pincode");
    const countryInput = document.getElementById("country");
    if (cityInput) cityInput.value = user.city || "";
    if (stateInput) stateInput.value = user.state || "";
    if (pincodeInput) pincodeInput.value = user.pincode || "";
    if (countryInput) countryInput.value = user.country || "India";

    const profileNameHeading = document.getElementById("profile-name-heading");
    const profileInitials = document.getElementById("profile-initials");
    if (profileNameHeading) profileNameHeading.textContent = fullName;
    if (profileInitials) profileInitials.textContent = initials;

    // Dynamic member-since date, tier/role badge & verification badge on profile.html
    const memberSinceEl = document.getElementById("profile-member-since");
    if (memberSinceEl && user.createdAt) {
      const joined = new Date(user.createdAt).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
      memberSinceEl.textContent = `Member since ${joined}`;
    }

    const tierBadgeEl = document.getElementById("profile-tier-badge");
    if (tierBadgeEl) {
      if (user.role === "admin") tierBadgeEl.textContent = "Admin";
      else if (user.role === "employee") tierBadgeEl.textContent = "Employee";
      else {
        const pts = user.arcPoints || 0;
        tierBadgeEl.textContent = pts >= 2000 ? "Gold Member" : pts >= 500 ? "Silver Member" : "Bronze Member";
      }
    }

    const verifiedBadgeEl = document.getElementById("profile-verified-badge");
    if (verifiedBadgeEl) {
      verifiedBadgeEl.textContent = user.emailVerified ? "Verified" : "Unverified";
    }
  } catch (err) {
    console.error("Account fetch error:", err);
  }

  function setupEditableSection(editBtnId, fieldIds, errorId, payloadBuilder) {
    const editBtn = document.getElementById(editBtnId);
    if (!editBtn) return;

    const fields = fieldIds.map((id) => document.getElementById(id)).filter(Boolean);
    const errorEl = document.getElementById(errorId);
    let isEditing = false;

    editBtn.addEventListener("click", async function (e) {
      e.preventDefault();
      if (errorEl) errorEl.style.display = "none";

      if (!isEditing) {
        fields.forEach((f) => (f.disabled = false));
        if (fields[0]) fields[0].focus();
        editBtn.querySelector("span").textContent = "Save";
        isEditing = true;
      } else {
        editBtn.querySelector("span").textContent = "Saving...";
        try {
          const res = await fetch("/api/me", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payloadBuilder()),
          });
          const data = await res.json();

          if (!res.ok) {
            if (errorEl) {
              errorEl.textContent = data.error || "Could not save changes.";
              errorEl.style.display = "block";
            }
            editBtn.querySelector("span").textContent = "Save";
            return;
          }

          fields.forEach((f) => (f.disabled = true));
          editBtn.querySelector("span").textContent = "Edit";
          isEditing = false;
        } catch (err) {
          if (errorEl) {
            errorEl.textContent = "Could not connect to server.";
            errorEl.style.display = "block";
          }
          editBtn.querySelector("span").textContent = "Save";
        }
      }
    });
  }

  setupEditableSection(
    "personal-edit-btn",
    ["fname", "lname", "phone", "dob", "gender"],
    "personal-error",
    () => ({
      firstName: document.getElementById("fname").value.trim(),
      lastName: document.getElementById("lname").value.trim(),
      phone: document.getElementById("phone").value.trim(),
      dob: document.getElementById("dob").value.trim(),
      gender: document.getElementById("gender").value,
    })
  );

  setupEditableSection(
    "contact-edit-btn",
    ["city", "state", "pincode", "country"],
    "contact-error",
    () => ({
      city: document.getElementById("city").value.trim(),
      state: document.getElementById("state").value.trim(),
      pincode: document.getElementById("pincode").value.trim(),
      country: document.getElementById("country").value.trim(),
    })
  );

  const signoutBtn = document.getElementById("signout-btn");
  if (signoutBtn) {
    signoutBtn.addEventListener("click", async function (e) {
      e.preventDefault();
      try {
        await fetch("/api/logout", { method: "POST" });
      } catch (err) {
        console.error("Logout error:", err);
      }
      // Clear local cart on sign-out so the next user doesn't see previous user's items
      localStorage.removeItem("arcmarket_cart");
      window.location.href = "log.html";
    });
  }
});
