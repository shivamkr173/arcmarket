// Shared account script for dashboard.html, profile.html, security.html & notifications.html
document.addEventListener("DOMContentLoaded", async function () {
  function toast(msg) {
    const old = document.querySelector(".arc-inline-toast");
    if (old) old.remove();
    const el = document.createElement("div");
    el.className = "arc-inline-toast";
    el.textContent = msg;
    el.style.cssText = "position:fixed;bottom:22px;right:22px;background:#1a1814;border:1px solid #EDD9A3;color:#EDD9A3;padding:11px 16px;border-radius:8px;font-size:13px;z-index:1600;box-shadow:0 10px 26px rgba(0,0,0,0.6);";
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 2400);
  }

  let currentUser = null;
  let activeOtpPurpose = null;

  function applyAvatar(avatarUrl, initials) {
    const profileImg = document.getElementById("profile-avatar-img");
    const profileInit = document.getElementById("profile-initials");
    if (profileImg && profileInit) {
      if (avatarUrl) {
        profileImg.src = avatarUrl;
        profileImg.style.display = "block";
        profileInit.style.display = "none";
      } else {
        profileImg.style.display = "none";
        profileInit.style.display = "";
        profileInit.textContent = initials;
      }
    }
  }

  try {
    const res = await fetch("/api/me");
    if (!res.ok) {
      window.location.href = "log.html";
      return;
    }

    const data = await res.json();
    const user = data.user;
    currentUser = user;
    const fullName = `${user.firstName} ${user.lastName || ""}`.trim();
    const initials = ((user.firstName?.[0] || "") + (user.lastName?.[0] || "")).toUpperCase() || "AM";

    const navName = document.getElementById("nav-name");
    const navEmail = document.getElementById("nav-email");
    const navInitials = document.getElementById("nav-initials");
    if (navName) navName.textContent = fullName;
    if (navEmail) navEmail.textContent = user.email;
    if (navInitials) navInitials.textContent = initials;

    const unreadEl = document.getElementById("nav-unread-count");
    if (unreadEl && data.unreadNotifications > 0) {
      unreadEl.textContent = `(${data.unreadNotifications})`;
    }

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
    const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v || ""; };
    setVal("fname", user.firstName);
    setVal("lname", user.lastName);
    setVal("email", user.email);
    setVal("phone", user.phone);
    setVal("dob", user.dob);
    setVal("gender", user.gender);
    setVal("city", user.city);
    setVal("state", user.state);
    setVal("pincode", user.pincode);
    setVal("country", user.country || "India");

    const profileNameHeading = document.getElementById("profile-name-heading");
    if (profileNameHeading) profileNameHeading.textContent = fullName;
    applyAvatar(user.avatarUrl, initials);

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
      verifiedBadgeEl.textContent =
        user.emailVerified && user.phoneVerified
          ? "Email & Phone Verified"
          : user.emailVerified
          ? "Email Verified"
          : user.phoneVerified
          ? "Phone Verified"
          : "Unverified";
    }

    // Hide OTP buttons if already verified
    const vEmailBtn = document.getElementById("verify-email-btn");
    const vPhoneBtn = document.getElementById("verify-phone-btn");
    if (vEmailBtn && user.emailVerified) { vEmailBtn.textContent = "✓ Email Verified"; vEmailBtn.disabled = true; }
    if (vPhoneBtn && user.phoneVerified) { vPhoneBtn.textContent = "✓ Phone Verified"; vPhoneBtn.disabled = true; }

    // Notification preferences toggles
    const prefs = user.notifications || {};
    ["orderUpdates", "smsAlerts", "promoOffers", "securityAlerts"].forEach((key) => {
      const chk = document.getElementById(`pref-${key}`);
      if (chk) {
        chk.checked = prefs[key] !== false;
        chk.addEventListener("change", async () => {
          const r = await fetch("/api/me/preferences", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ [key]: chk.checked }),
          });
          if (r.ok) toast("Preference saved");
          else toast("Could not save preference");
        });
      }
    });
  } catch (err) {
    console.error("Account fetch error:", err);
  }

  // Avatar upload (compresses image on canvas to max 256px JPEG)
  const avatarTrigger = document.getElementById("avatar-upload-trigger");
  const avatarInput = document.getElementById("avatar-file-input");
  if (avatarTrigger && avatarInput) {
    avatarTrigger.addEventListener("click", (e) => {
      e.preventDefault();
      avatarInput.click();
    });
    avatarInput.addEventListener("change", () => {
      const file = avatarInput.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = async () => {
          const canvas = document.createElement("canvas");
          const size = 256;
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext("2d");
          const scale = Math.max(size / img.width, size / img.height);
          const x = (size - img.width * scale) / 2;
          const y = (size - img.height * scale) / 2;
          ctx.drawImage(img, x, y, img.width * scale, img.height * scale);
          const dataUrl = canvas.toDataURL("image/jpeg", 0.8);

          const res = await fetch("/api/me/avatar", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ avatarUrl: dataUrl }),
          });
          if (res.ok) {
            applyAvatar(dataUrl, "");
            toast("Profile photo updated!");
          } else {
            const d = await res.json();
            toast(d.error || "Photo upload failed");
          }
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // Email / Phone OTP verification modal (Profile page)
  const otpOverlay = document.getElementById("otp-modal-overlay");
  async function startOtp(purpose, title) {
    const res = await fetch("/api/security/otp/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ purpose }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast(data.error || "Could not send OTP");
      return;
    }
    activeOtpPurpose = purpose;
    document.getElementById("otp-modal-title").textContent = title;
    document.getElementById("otp-modal-desc").textContent = data.message || "Enter 6-digit OTP.";
    const demoBox = document.getElementById("otp-demo-box");
    if (data.demoOtp) {
      document.getElementById("otp-demo-code").textContent = data.demoOtp;
      demoBox.style.display = "block";
    } else {
      demoBox.style.display = "none";
    }
    document.getElementById("otp-input").value = "";
    document.getElementById("otp-error").style.display = "none";
    otpOverlay.style.display = "flex";
  }

  document.getElementById("verify-email-btn")?.addEventListener("click", () => startOtp("verify_email", "Verify Email Address"));
  document.getElementById("verify-phone-btn")?.addEventListener("click", () => startOtp("verify_phone", "Verify Phone Number"));
  document.getElementById("otp-cancel-btn")?.addEventListener("click", () => (otpOverlay.style.display = "none"));
  document.getElementById("otp-verify-btn")?.addEventListener("click", async () => {
    const otp = document.getElementById("otp-input").value.trim();
    const errEl = document.getElementById("otp-error");
    errEl.style.display = "none";
    const res = await fetch("/api/security/otp/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ purpose: activeOtpPurpose, otp }),
    });
    const data = await res.json();
    if (!res.ok) {
      errEl.textContent = data.error || "Invalid OTP";
      errEl.style.display = "block";
      return;
    }
    otpOverlay.style.display = "none";
    toast(data.message || "Verified!");
    setTimeout(() => window.location.reload(), 900);
  });

  // Editable sections (Personal & Contact)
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
            if (errorEl) { errorEl.textContent = data.error || "Could not save changes."; errorEl.style.display = "block"; }
            editBtn.querySelector("span").textContent = "Save";
            return;
          }
          fields.forEach((f) => (f.disabled = true));
          editBtn.querySelector("span").textContent = "Edit";
          isEditing = false;
          toast("Profile updated & logged!");
        } catch {
          if (errorEl) { errorEl.textContent = "Could not connect to server."; errorEl.style.display = "block"; }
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

  // Danger Zone: Deactivate
  document.getElementById("deactivate-account-btn")?.addEventListener("click", async () => {
    if (!confirm("Deactivate your account? You will be signed out and Admin can reactivate it.")) return;
    const res = await fetch("/api/me/deactivate", { method: "POST" });
    const data = await res.json();
    if (!res.ok) { toast(data.error || "Could not deactivate"); return; }
    localStorage.removeItem("arcmarket_cart");
    window.location.href = "log.html";
  });

  // Danger Zone: Delete
  document.getElementById("delete-account-btn")?.addEventListener("click", async () => {
    const typed = prompt('This permanently deletes your account.\nType DELETE in capitals to confirm:');
    if (typed !== "DELETE") return;
    const res = await fetch("/api/me", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirmText: "DELETE" }),
    });
    const data = await res.json();
    if (!res.ok) { toast(data.error || "Could not delete account"); return; }
    localStorage.removeItem("arcmarket_cart");
    window.location.href = "log.html";
  });

  // Sign Out
  const signoutBtn = document.getElementById("signout-btn");
  if (signoutBtn) {
    signoutBtn.addEventListener("click", async function (e) {
      e.preventDefault();
      await fetch("/api/logout", { method: "POST" }).catch(() => {});
      localStorage.removeItem("arcmarket_cart");
      window.location.href = "log.html";
    });
  }
});
