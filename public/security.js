// ArcMarket Security Page - sab kuch real backend se connected hai
// (password change, 2FA settings, active sessions, activity log)

document.addEventListener("DOMContentLoaded", async function () {
  const esc = window.ArcUtils ? window.ArcUtils.escapeHtml : (v) => String(v ?? "");
  let userHasPassword = true;

  // ---------------------------------------------------------
  // Eye icon - password show/hide toggle (Change Password ke teeno fields ke liye)
  // ---------------------------------------------------------
  document.querySelectorAll(".eye-btn").forEach((btn) => {
    btn.addEventListener("click", function () {
      const target = document.getElementById(this.dataset.target);
      if (!target) return;
      const icon = this.querySelector("i");
      if (target.type === "password") {
        target.type = "text";
        icon.className = "ti ti-eye-off";
      } else {
        target.type = "password";
        icon.className = "ti ti-eye";
      }
    });
  });

  // ---------------------------------------------------------
  // Password strength meter - "New Password" field me type karte hi live update hota hai
  // ---------------------------------------------------------
  const newPwInput = document.getElementById("newpw");
  const strengthSegs = [
    document.getElementById("s1"),
    document.getElementById("s2"),
    document.getElementById("s3"),
    document.getElementById("s4"),
  ];
  const strengthLabel = document.getElementById("slbl");

  function calcStrength(pw) {
    let score = 0;
    if (pw.length >= 8) score++;
    if (pw.length >= 12) score++;
    if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score++;
    if (/[0-9]/.test(pw)) score++;
    if (/[^A-Za-z0-9]/.test(pw)) score++;
    return Math.min(score, 4);
  }

  if (newPwInput) {
    newPwInput.addEventListener("input", function () {
      const pw = this.value;
      const score = pw.length === 0 ? 0 : calcStrength(pw);

      const colors = ["#E24B4A", "#EF9F27", "#EDD9A3", "#4CAF50"];
      const labels = ["Weak", "Fair", "Good", "Strong"];

      strengthSegs.forEach((seg, idx) => {
        if (!seg) return;
        if (idx < score) {
          seg.style.background = colors[Math.max(score - 1, 0)];
        } else {
          seg.style.background = "rgba(237, 217, 163, 0.08)";
        }
      });

      if (strengthLabel) {
        strengthLabel.textContent = pw.length === 0 ? "Password strength" : labels[Math.max(score - 1, 0)];
      }
    });
  }

  // ---------------------------------------------------------
  // Change Password - real backend call
  // ---------------------------------------------------------
  const updatePasswordBtn = document.getElementById("update-password-btn");
  if (updatePasswordBtn) {
    updatePasswordBtn.addEventListener("click", async function (e) {
      e.preventDefault();

      const curpw = document.getElementById("curpw").value;
      const newpw = document.getElementById("newpw").value;
      const confirmpw = document.getElementById("confirmpw").value;
      const errorEl = document.getElementById("password-error");
      const successEl = document.getElementById("password-success");

      errorEl.style.display = "none";
      successEl.style.display = "none";

      if ((userHasPassword && !curpw) || !newpw || !confirmpw) {
        errorEl.textContent = "Please fill in all required password fields.";
        errorEl.style.display = "block";
        return;
      }
      if (newpw !== confirmpw) {
        errorEl.textContent = "Naya password aur confirm password match nahi kar rahe.";
        errorEl.style.display = "block";
        return;
      }

      updatePasswordBtn.textContent = "Updating...";
      updatePasswordBtn.disabled = true;

      try {
        const res = await fetch("/api/security/password", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ currentPassword: curpw, newPassword: newpw }),
        });
        const data = await res.json();

        if (!res.ok) {
          errorEl.textContent = data.error || "Password update nahi ho paaya.";
          errorEl.style.display = "block";
          updatePasswordBtn.textContent = "Update Password";
          updatePasswordBtn.disabled = false;
          return;
        }

        successEl.textContent = "Password successfully update ho gaya.";
        successEl.style.display = "block";
        document.getElementById("curpw").value = "";
        document.getElementById("newpw").value = "";
        document.getElementById("confirmpw").value = "";
        strengthSegs.forEach((seg) => seg && (seg.style.background = "rgba(237, 217, 163, 0.08)"));
        if (strengthLabel) strengthLabel.textContent = "Password strength";
        updatePasswordBtn.textContent = "Update Password";
        updatePasswordBtn.disabled = false;

        loadActivityAndScore(); // activity log me naya entry aa gaya hoga, refresh kar do
      } catch (err) {
        errorEl.textContent = "Server se connect nahi ho paaya.";
        errorEl.style.display = "block";
        updatePasswordBtn.textContent = "Update Password";
        updatePasswordBtn.disabled = false;
      }
    });
  }

  // ---------------------------------------------------------
  // 2FA toggles - real backend me save hote hain
  // ---------------------------------------------------------
  async function toggle2FA(method, enabled) {
    try {
      await fetch("/api/security/2fa", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method, enabled }),
      });
      loadActivityAndScore();
    } catch (err) {
      console.error("2FA toggle error:", err);
    }
  }

  const smsToggle = document.getElementById("sms-2fa-toggle");
  const emailToggle = document.getElementById("email-2fa-toggle");
  const authenticatorBtn = document.getElementById("authenticator-toggle-btn");

  if (smsToggle) {
    smsToggle.addEventListener("change", function () {
      toggle2FA("sms", this.checked);
    });
  }
  if (emailToggle) {
    emailToggle.addEventListener("change", function () {
      toggle2FA("email", this.checked);
    });
  }
  if (authenticatorBtn) {
    authenticatorBtn.addEventListener("click", async function () {
      const currentlyEnabled = this.dataset.enabled === "true";
      const newState = !currentlyEnabled;
      this.dataset.enabled = String(newState);
      this.textContent = newState ? "Disable" : "Enable";
      await toggle2FA("authenticator", newState);
    });
  }

  // ---------------------------------------------------------
  // Security Score + Activity Log + 2FA current state - ek saath load karte hain
  // ---------------------------------------------------------
  async function loadActivityAndScore() {
    try {
      const res = await fetch("/api/security/overview");
      if (!res.ok) return;
      const data = await res.json();

      // Score
      const scoreNum = document.getElementById("score-num");
      const scoreTitle = document.getElementById("score-title");
      const scoreDesc = document.getElementById("score-desc");
      const scoreTips = document.getElementById("score-tips");

      if (scoreNum) scoreNum.textContent = data.score;
      if (scoreTitle) scoreTitle.textContent = `Security Score: ${data.scoreLabel}`;
      if (scoreDesc) {
        scoreDesc.textContent =
          data.scoreLabel === "Excellent"
            ? "Great job! Your account is well protected."
            : "Enable two-factor authentication and use a stronger password to improve your score.";
      }
      userHasPassword = data.hasPassword !== false;
      const curPwField = document.getElementById("curpw");
      if (curPwField && !userHasPassword) {
        curPwField.placeholder = "Not required for social login (set a password below)";
        curPwField.disabled = true;
      }

      if (scoreTips) {
        scoreTips.innerHTML = data.tips
          .map(
            (tip) => `
              <span class="tip ${tip.done ? "done" : ""}">
                <i class="ti ${tip.done ? "ti-check" : "ti-alert-circle"}" style="font-size:10px"></i> ${esc(tip.label)}
              </span>
            `
          )
          .join("");
      }

      // 2FA current state (page load pe checkbox/button sahi state me dikhein)
      if (smsToggle) smsToggle.checked = data.twoFactor.smsEnabled;
      if (emailToggle) emailToggle.checked = data.twoFactor.emailEnabled;
      if (authenticatorBtn) {
        authenticatorBtn.dataset.enabled = String(data.twoFactor.authenticatorEnabled);
        authenticatorBtn.textContent = data.twoFactor.authenticatorEnabled ? "Disable" : "Enable";
      }

      // Activity log
      const activityListEl = document.getElementById("activity-list");
      if (activityListEl) {
        if (data.activityLog.length === 0) {
          activityListEl.innerHTML = `<div class="activity-row"><div class="act-title">No activity yet</div></div>`;
        } else {
          const typeMap = {
            login: { dot: "success", title: "Successful login" },
            password_changed: { dot: "success", title: "Password changed" },
            password_reset_requested: { dot: "warning", title: "Password reset requested" },
            "2fa_toggled": { dot: "warning", title: "2FA preference changed" },
            session_revoked: { dot: "warning", title: "Session ended" },
            order_status_updated: { dot: "success", title: "Order status updated" },
            role_changed: { dot: "warning", title: "User role changed" },
            user_status_changed: { dot: "warning", title: "Account status changed" },
            user_created: { dot: "success", title: "User account created" },
          };

          activityListEl.innerHTML = data.activityLog
            .map((event) => {
              const info = typeMap[event.type] || { dot: "success", title: event.type };
              const when = new Date(event.at).toLocaleString("en-IN", {
                day: "numeric",
                month: "short",
                year: "numeric",
                hour: "numeric",
                minute: "2-digit",
              });
              return `
                <div class="activity-row">
                  <div class="act-dot ${info.dot}"></div>
                  <div>
                    <div class="act-title">${esc(info.title)}</div>
                    <div class="act-meta">${esc(event.meta)} · ${esc(when)}</div>
                  </div>
                </div>
              `;
            })
            .join("");
        }
      }
    } catch (err) {
      console.error("Security overview load error:", err);
    }
  }

  loadActivityAndScore();

  // ---------------------------------------------------------
  // Active Sessions - real MongoDB-backed sessions
  // ---------------------------------------------------------
  async function loadSessions() {
    const sessionsListEl = document.getElementById("sessions-list");
    if (!sessionsListEl) return;

    try {
      const res = await fetch("/api/security/sessions");
      if (!res.ok) return;
      const data = await res.json();

      if (data.sessions.length === 0) {
        sessionsListEl.innerHTML = `<div class="session-row"><div class="session-info"><div class="session-name">No active sessions found</div></div></div>`;
        return;
      }

      sessionsListEl.innerHTML = data.sessions
        .map((s) => {
          const when = s.loginAt
            ? new Date(s.loginAt).toLocaleString("en-IN", {
                day: "numeric",
                month: "short",
                hour: "numeric",
                minute: "2-digit",
              })
            : "Unknown";
          return `
            <div class="session-row">
              <div class="device-icon"><i class="ti ti-device-laptop"></i></div>
              <div class="session-info">
                <div class="session-name">
                  ${esc(s.userAgent)}
                  ${s.isCurrent ? '<span class="current-badge">Current</span>' : ""}
                </div>
                <div class="session-meta">Logged in: ${esc(when)}<br>IP: ${esc(s.ip)}</div>
              </div>
              ${
                s.isCurrent
                  ? ""
                  : `<button class="revoke-btn" data-id="${esc(s.id)}">Revoke</button>`
              }
            </div>
          `;
        })
        .join("");

      sessionsListEl.querySelectorAll(".revoke-btn").forEach((btn) => {
        btn.addEventListener("click", async function () {
          this.textContent = "Revoking...";
          this.disabled = true;
          try {
            await fetch(`/api/security/sessions/${this.dataset.id}/revoke`, { method: "POST" });
            loadSessions();
            loadActivityAndScore();
          } catch (err) {
            console.error("Revoke session error:", err);
          }
        });
      });
    } catch (err) {
      console.error("Sessions load error:", err);
    }
  }

  loadSessions();

  const revokeAllBtn = document.getElementById("revoke-all-btn");
  if (revokeAllBtn) {
    revokeAllBtn.addEventListener("click", async function () {
      const originalText = this.innerHTML;
      this.textContent = "Signing out...";
      try {
        await fetch("/api/security/sessions/revoke-others", { method: "POST" });
        loadSessions();
        loadActivityAndScore();
      } catch (err) {
        console.error("Revoke all error:", err);
      } finally {
        this.innerHTML = originalText;
      }
    });
  }
});
