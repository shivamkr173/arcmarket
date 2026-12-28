const mongoose = require("mongoose");

// Central platform-wide audit log visible exclusively in Admin Panel
// Never store raw passwords, hashes, OTP secrets, or tokens in details/meta.
const auditLogSchema = new mongoose.Schema(
  {
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
    actorName: { type: String, default: "System" },
    actorEmail: { type: String, default: "" },
    actorRole: { type: String, default: "customer" },
    action: { type: String, required: true, index: true },
    details: { type: String, default: "", maxlength: 400 },
    ip: { type: String, default: "" },
  },
  { timestamps: true }
);

module.exports = mongoose.model("AuditLog", auditLogSchema);
