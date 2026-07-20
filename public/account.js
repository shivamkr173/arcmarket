// Yeh script dashboard.html, profile.html aur security.html teeno me use hota hai.
// Kaam: 1) logged-in user ki real details laana aur navbar/page me dikhana
//       2) Sign Out button ko kaam karwana

document.addEventListener("DOMContentLoaded", async function () {
  try {
    const res = await fetch("/api/me");

    if (!res.ok) {
      // agar login hi nahi hai (session expire ho gaya ya kabhi login hi nahi kiya), login page bhej do
      window.location.href = "log.html";
      return;
    }

    const data = await res.json();
    const user = data.user;
    const fullName = `${user.firstName} ${user.lastName}`;
    const initials = (user.firstName[0] || "") + (user.lastName[0] || "");

    // navbar ke top wale card me naam/email/initials bharo (dashboard, profile, security teeno me hai)
    const navName = document.getElementById("nav-name");
    const navEmail = document.getElementById("nav-email");
    const navInitials = document.getElementById("nav-initials");
    if (navName) navName.textContent = fullName;
    if (navEmail) navEmail.textContent = user.email;
    if (navInitials) navInitials.textContent = initials.toUpperCase();

    // dashboard.html ka greeting message
    const greeting = document.getElementById("nav-greeting");
    if (greeting) {
      const hour = new Date().getHours();
      const timeGreeting = hour < 12 ? "Good Morning" : hour < 17 ? "Good Afternoon" : "Good Evening";
      greeting.textContent = `${timeGreeting}, ${user.firstName} 👋`;
    }

    // profile.html ke personal information fields (agar page pe maujood hain)
    const fnameInput = document.getElementById("fname");
    const lnameInput = document.getElementById("lname");
    const emailInput = document.getElementById("email");
    const phoneInput = document.getElementById("phone");
    const dobInput = document.getElementById("dob");
    const genderInput = document.getElementById("gender");
    if (fnameInput) fnameInput.value = user.firstName;
    if (lnameInput) lnameInput.value = user.lastName;
    if (emailInput) emailInput.value = user.email;
    if (phoneInput) phoneInput.value = user.phone || "";
    if (dobInput) dobInput.value = user.dob || "";
    if (genderInput) genderInput.value = user.gender || "";

    // profile.html ke Contact & Location fields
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
    if (profileInitials) profileInitials.textContent = initials.toUpperCase();
  } catch (err) {
    console.error("Account fetch error:", err);
  }

  // ---------------------------------------------------------
  // Profile "Edit" / "Save" toggle logic - dono sections (Personal Info + Contact)
  // ke liye same pattern use karte hain
  // ---------------------------------------------------------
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
        // Edit mode me jao - fields ko enable karo
        fields.forEach((f) => (f.disabled = false));
        if (fields[0]) fields[0].focus();
        editBtn.querySelector("span").textContent = "Save";
        isEditing = true;
      } else {
        // Save karo - backend ko update bhejo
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
              errorEl.textContent = data.error || "Save nahi ho paaya.";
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
            errorEl.textContent = "Server se connect nahi ho paaya.";
            errorEl.style.display = "block";
          }
          editBtn.querySelector("span").textContent = "Save";
        }
      }
    });
  }

  // Personal Information section (email jaan-boojh kar editable nahi rakha - identity field hai)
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

  // Contact & Location section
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

  // Sign Out button - jahan bhi #signout-btn mile, use kaam karwao
  const signoutBtn = document.getElementById("signout-btn");
  if (signoutBtn) {
    signoutBtn.addEventListener("click", async function (e) {
      e.preventDefault();
      try {
        await fetch("/api/logout", { method: "POST" });
      } catch (err) {
        console.error("Logout error:", err);
      }
      window.location.href = "log.html";
    });
  }
});
