import mongoose, { Document, Schema } from 'mongoose';

interface IParty extends Document {
  partyId: string;
  leader: string;
  members: string[];
  createdAt: Date;
  lastActiveTime: Date;
  maxMembers: number;
  isPrivate: boolean;
  /** /party private: the party's /party queue starts private games (and it can duel other parties). */
  privateGames: boolean;
  /** /party autowarp: when the leader joins a queue VC, members in voice are moved there too. */
  autoWarp: boolean;
  description: string;
  /** The last Discord private game: who played, on which map, and the teams, so the next one starts the same. */
  lastPrivate?: { members: string[]; map: string; teams: string[][] };
}

const PartySchema: Schema = new Schema({
  partyId: { type: String, required: true, unique: true },
  leader: { type: String, required: true },
  members: [{ type: String, required: true }],
  createdAt: { type: Date, default: Date.now },
  lastActiveTime: { type: Date, default: Date.now },
  maxMembers: { type: Number, default: 8 },
  isPrivate: { type: Boolean, default: false },
  privateGames: { type: Boolean, default: false },
  autoWarp: { type: Boolean, default: false },
  description: { type: String, default: '' },
  lastPrivate: {
    type: new Schema({ members: [String], map: String, teams: [[String]] }, { _id: false }),
    default: undefined,
  }
});

PartySchema.index({ lastActiveTime: 1 });
PartySchema.index({ isPrivate: 1, lastActiveTime: -1 });
PartySchema.index({ members: 1 });
PartySchema.index({ leader: 1 });

export default mongoose.model<IParty>('Party', PartySchema);