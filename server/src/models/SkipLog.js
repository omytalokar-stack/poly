import mongoose from 'mongoose';

const skipLogSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, maxlength: 48 },
    message: { type: String, required: true, maxlength: 180 },
    marketSlug: { type: String, maxlength: 180 },
    createdAt: { type: Date, required: true, default: Date.now },
  },
  { versionKey: false, strict: 'throw' },
);

skipLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 604800 });
skipLogSchema.index({ createdAt: -1 });

export const SkipLog = mongoose.model('SkipLog', skipLogSchema);
