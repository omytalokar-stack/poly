import mongoose from 'mongoose';

const dailySnapshotSchema = new mongoose.Schema(
  {
    dateKey: { type: String, required: true, maxlength: 10, unique: true },
    availableFundUsd: { type: Number, required: true, min: 0 },
    capturedAt: { type: Date, required: true },
  },
  { timestamps: true, strict: 'throw' },
);

dailySnapshotSchema.index({ capturedAt: -1 });

export const DailySnapshot = mongoose.model('DailySnapshot', dailySnapshotSchema);
