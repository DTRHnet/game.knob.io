import React, { useState } from 'react';
import { ArcadeModifier, GameMode, PlayerState } from '../game/types';
import { TouchJoysticks } from './TouchJoysticks';
import { StaffName } from './StaffName';
import { OBJECTIVE_STRIP_TEXT } from '../game/onboarding';

export interface HudSnapshot {
  timeRemaining: number;
  mode: GameMode;
  mapName: string;
  arcadeModifier: ArcadeModifier;
  advancedPhysics: boolean;
  players: Array<{
    id: string;
    name: string;
    staff?: boolean;
    color: string;
    stocks: number;
    alive: boolean;
    knockouts: number;
    objectiveScore: number;
    isHuman: boolean;
    hasFlag: boolean;
  }>;
  humanAlive: boolean;
  humanSpeed: number;
  humanBounceChain: number;
  humanMass: number;
  humanAirJumps: number;
}

interface GameHudProps {
  hud: HudSnapshot;
  muted: boolean;
  spectatorMode: boolean;
  touchControlsEnabled: boolean;
  /** The show/hide toggle is itself a mobile-only affordance: on a
   *  desktop there are no touch controls to toggle. */
  showTouchToggle?: boolean;
  onToggleMute: () => void;
  onTogglePause: () => void;
  onRestart: () => void;
  onToggleSpectatorCam: () => void;
  onToggleTouchControls: () => void;
  /** Net-play debug (plan \u00a74.7): shown only in an online match. */
  /** CG-ONB: the first-match objective strip (App owns the
   *  once-per-profile timing; the HUD only renders it). */
  showObjectiveStrip?: boolean;
  netActive?: boolean;
  showNetDebug?: boolean;
  onToggleNetDebug?: () => void;
  onTouchInput: (
    key: 'left' | 'right' | 'up' | 'down' | 'heavy' | 'emote' | 'spinLeft' | 'spinRight',
    pressed: boolean
  ) => void;
  onTouchAnalog?: (moveX: number) => void;
  /** Room chat for spectators (2026-12-05): while watching a live
   *  match the lobby modal is closed, so without this panel a
   *  spectator had no way to send room chat at all. */
  /** Portal settings (CG-A): the portal asked for chat off. */
  chatDisabled?: boolean;
  chatMessages?: Array<{
    id: string;
    sender: string;
    text: string;
    time: string;
    spectator?: boolean;
    staff?: boolean;
  }>;
  onSendChat?: (text: string) => void;
}

const MODIFIER_NAME: Record<ArcadeModifier, string> = {
  none: '',
  low_g: 'Low Gravity',
  bumper_chaos: 'Bumper Mania',
  heavy_clash: 'Heavy Clash',
  hyper_bounce: 'Hyper Bounce',
};

export const GameHud: React.FC<GameHudProps> = ({
  hud,
  muted,
  spectatorMode,
  touchControlsEnabled,
  showTouchToggle,
  onToggleMute,
  onTogglePause,
  onRestart,
  onToggleSpectatorCam,
  onToggleTouchControls,
  netActive,
  showNetDebug,
  onToggleNetDebug,
  onTouchInput,
  onTouchAnalog,
  chatMessages,
  chatDisabled,
  onSendChat,
  showObjectiveStrip,
}) => {
  const [chatText, setChatText] = useState('');
  const mins = Math.floor(hud.timeRemaining / 60);
  const secs = Math.floor(hud.timeRemaining % 60)
    .toString()
    .padStart(2, '0');

  return (
    <div className="fixed inset-0 z-10 pointer-events-none flex flex-col justify-between p-3 sm:p-5 select-none">
      {/* Top Perimeter Row: Left Info Cluster + Right Utility Controls */}
      <div className="flex items-start justify-between gap-2 min-w-0">
        {/* Top-Left Compact Match Readout */}
        <div
          className="px-2.5 sm:px-3.5 py-1.5 sm:py-2 rounded-lg border border-white/10 min-w-0"
          style={{ background: 'rgba(14, 18, 27, 0.86)' }}
        >
          <div className="flex items-baseline gap-2 sm:gap-3 min-w-0">
            <span
              className="text-lg sm:text-3xl font-bold tabular-nums text-white leading-none shrink-0"
              style={{ fontFamily: 'var(--font-mono)', paintOrder: 'stroke fill' }}
            >
              {mins}:{secs}
            </span>
            <div className="flex items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs text-slate-300 font-medium min-w-0">
              <span className="uppercase tracking-wider text-slate-400 shrink-0">{hud.mode}</span>
              <span aria-hidden="true" className="hidden sm:inline">·</span>
              <span className="text-slate-100 truncate max-w-[85px] sm:max-w-none hidden sm:inline">{hud.mapName}</span>
              {hud.arcadeModifier !== 'none' && (
                <>
                  <span aria-hidden="true" className="hidden md:inline">·</span>
                  <span className="text-amber-400 hidden md:inline">{MODIFIER_NAME[hud.arcadeModifier]}</span>
                </>
              )}
              <span aria-hidden="true" className="hidden sm:inline">·</span>
              <span
                className="font-mono tabular-nums text-cyan-300 hidden sm:inline"
                title="Player Momentum Speed"
              >
                {hud.humanSpeed} u/s
              </span>
              {hud.humanMass > 1.05 && (
                <span
                  className="font-mono tabular-nums text-amber-300 hidden sm:inline shrink-0"
                  title="Current Weight Multiplier"
                >
                  {hud.humanMass.toFixed(2)}x WT
                </span>
              )}
              {hud.humanBounceChain >= 1 && (
                <span
                  className="font-mono tabular-nums font-bold text-emerald-400 shrink-0"
                  title="Active Bounce Chain"
                >
                  x{hud.humanBounceChain}
                </span>
              )}
              {hud.humanAirJumps > 0 && (
                <span
                  className="font-mono tabular-nums text-sky-300 hidden sm:inline shrink-0"
                  title="Double Jump Ready"
                >
                  2J
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Top-Right Compact Utility Icon Buttons */}
        <div className="flex items-center gap-1.5 sm:gap-2 pointer-events-auto shrink-0">
          {showTouchToggle && (
            <button
              type="button"
              tabIndex={-1}
              aria-label={touchControlsEnabled ? 'Hide Touch Joysticks' : 'Show Touch Joysticks'}
              title="Toggle Touch Controls"
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleTouchControls();
              }}
              className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center rounded-lg border border-white/15 text-slate-200 hover:bg-white/10 transition-colors cursor-pointer"
              style={{ background: 'rgba(14, 18, 27, 0.86)' }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="2" y="6" width="20" height="12" rx="3" />
                <path d="M6 12h4M8 10v4M15 11h.01M18 13h.01" strokeLinecap="round" />
              </svg>
            </button>
          )}

          {netActive && onToggleNetDebug && (
            <button
              type="button"
              tabIndex={-1}
              aria-label={showNetDebug ? 'Hide Net Debug' : 'Show Net Debug'}
              title="Net debug: tick / RTT / correction (plan \u00a74.7)"
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleNetDebug();
              }}
              className={`px-2.5 h-8 sm:h-9 flex items-center justify-center rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                showNetDebug
                  ? 'border-amber-400/50 text-amber-200 bg-amber-500/20'
                  : 'border-white/15 text-slate-200 hover:bg-white/10'
              }`}
              style={{ background: 'rgba(14, 18, 27, 0.88)' }}
            >
              NET
            </button>
          )}

          {(!hud.humanAlive || spectatorMode) && (
            <button
              type="button"
              tabIndex={-1}
              aria-label="Toggle Spectator Camera"
              title="Spectator Camera (V)"
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleSpectatorCam();
              }}
              className="px-2.5 h-8 sm:h-9 flex items-center justify-center rounded-lg border border-cyan-400/40 text-cyan-200 text-xs font-semibold hover:bg-cyan-500/20 transition-colors cursor-pointer whitespace-nowrap"
              style={{ background: 'rgba(14, 18, 27, 0.88)' }}
            >
              {spectatorMode ? 'Free Cam' : 'Spectate'}
            </button>
          )}

          <button
            type="button"
            tabIndex={-1}
            aria-label={muted ? 'Unmute Audio' : 'Mute Audio'}
            title="Mute (M)"
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleMute();
            }}
            className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center rounded-lg border border-white/15 text-slate-200 hover:bg-white/10 transition-colors cursor-pointer"
            style={{ background: 'rgba(14, 18, 27, 0.86)' }}
          >
            {muted ? (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M11 5L6 9H2v6h4l5 4V5z" />
                <path d="M23 9l-6 6M17 9l6 6" strokeLinecap="round" />
              </svg>
            ) : (
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M11 5L6 9H2v6h4l5 4V5z" />
                <path d="M15.5 8.5a5 5 0 010 7M19 5a10 10 0 010 14" strokeLinecap="round" />
              </svg>
            )}
          </button>

          <button
            type="button"
            tabIndex={-1}
            aria-label="Restart Match"
            title="Restart (R)"
            onClick={(e) => {
              e.currentTarget.blur();
              onRestart();
            }}
            className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center rounded-lg border border-white/15 text-slate-200 hover:bg-white/10 transition-colors cursor-pointer"
            style={{ background: 'rgba(14, 18, 27, 0.86)' }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M3 12a9 9 0 109-9 9.75 9.75 0 00-6.74 2.74L3 8" strokeLinecap="round" />
              <path d="M3 3v5h5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>

          <button
            type="button"
            tabIndex={-1}
            aria-label="Pause Game"
            title="Pause (Esc / P)"
            onClick={(e) => {
              e.currentTarget.blur();
              onTogglePause();
            }}
            className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center rounded-lg border border-white/15 text-slate-200 hover:bg-white/10 transition-colors cursor-pointer"
            style={{ background: 'rgba(14, 18, 27, 0.86)' }}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
              <rect x="6" y="5" width="4" height="14" rx="1" />
              <rect x="14" y="5" width="4" height="14" rx="1" />
            </svg>
          </button>
        </div>
      </div>

      {/* Spectator room chat (2026-12-05): last messages + send box,
          shown only while spectating a live room. */}
      {spectatorMode && onSendChat && !chatDisabled && (
        <div
          className="pointer-events-auto self-start w-72 max-w-[80vw] rounded-lg border border-white/10 p-2 flex flex-col gap-1.5"
          style={{ background: 'rgba(14, 18, 27, 0.88)' }}
        >
          <div className="max-h-24 overflow-y-auto text-[11px] space-y-0.5">
            {(chatMessages ?? []).slice(-4).map((c) => (
              <div key={c.id} className="text-slate-300">
                <strong className="text-white mr-1"><StaffName name={c.sender} staff={c.staff} />:</strong>
                {c.spectator && (
                  <span className="text-cyan-300 text-[10px] font-semibold mr-1">
                    watching
                  </span>
                )}
                <span>{c.text}</span>
              </div>
            ))}
            {(chatMessages ?? []).length === 0 && (
              <div className="text-slate-500">Room chat</div>
            )}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!chatText.trim()) return;
              onSendChat(chatText);
              setChatText('');
            }}
            className="flex gap-1.5"
          >
            <input
              type="text"
              aria-label="Spectator Room Chat Message"
              value={chatText}
              onChange={(e) => setChatText(e.target.value)}
              placeholder="Chat as spectator..."
              className="flex-1 min-w-0 bg-[#141B29] border border-white/12 rounded-md px-2 py-1 text-[11px] text-white"
            />
            <button
              type="submit"
              className="px-2.5 py-1 rounded-md bg-[#1F293D] text-[11px] font-semibold text-white cursor-pointer"
            >
              Send
            </button>
          </form>
        </div>
      )}

      {/* CG-ONB: first-match objective strip — top-centre under
          the HUD bar, clear of the arena centre. */}
      {showObjectiveStrip && (
        <div
          data-testid="objective-strip"
          className="absolute left-1/2 top-16 sm:top-20 -translate-x-1/2 px-4 py-1.5 rounded-full border border-white/15 text-[13px] sm:text-sm font-semibold text-white whitespace-nowrap"
          style={{ background: 'rgba(14, 18, 27, 0.9)' }}
        >
          {OBJECTIVE_STRIP_TEXT}
        </div>
      )}

      {/* Bottom Perimeter Row: Player Stock & Objective Strip + Optional Touch Controls */}
      <div className="flex flex-col gap-3">
        {touchControlsEnabled && (
          <TouchJoysticks onTouchInput={onTouchInput} onTouchAnalog={onTouchAnalog} />
        )}

        <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-3">
          {hud.players.map((p) => (
            <div
              key={p.id}
              className="flex items-center gap-2.5 px-3 py-1.5 rounded-lg border border-white/10"
              style={{
                background: p.isHuman ? 'rgba(24, 33, 52, 0.92)' : 'rgba(14, 18, 27, 0.84)',
                opacity: p.stocks > 0 || p.alive ? 1 : 0.45,
              }}
            >
              <span
                className="w-3 h-3 rounded-full shrink-0 border border-white/50"
                style={{ backgroundColor: p.color }}
              />
              <span className="text-xs font-semibold text-slate-100 whitespace-nowrap">
                <StaffName name={p.name} staff={p.staff} />
              </span>

              {/* Stock Pips */}
              <div className="flex items-center gap-1" aria-label={`${p.stocks} stocks`}>
                {[0, 1, 2].map((idx) => (
                  <span
                    key={idx}
                    className="w-2 h-2 rounded-full"
                    style={{
                      backgroundColor: idx < p.stocks ? p.color : 'rgba(148, 163, 184, 0.25)',
                    }}
                  />
                ))}
              </div>

              <span className="text-[11px] font-mono tabular-nums text-slate-400">
                {hud.mode === 'koth'
                  ? `${Math.round(p.objectiveScore)}%`
                  : hud.mode === 'ctf'
                  ? `${p.objectiveScore}/3`
                  : `${p.knockouts} KO`}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
