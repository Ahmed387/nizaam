import { useCallback, useEffect, useRef, useState } from "react";
import { cairoTodayDay } from "@/lib/cairoDate";
import { cairoNowTime } from "@/lib/movementTime";

/**
 * «التاريخ والوقت» on every form (owner 2026-12-11 «زي اللي في الصورة وتكون دايما الوقت والتاريخ الحالين غير لو احنا
 * غيرنا فيهم»): the date and the hour open on NOW and keep following the clock while the form is open; the part the
 * person changed stays as he typed it. «الآن» puts both back on the clock. A form sends the hour only when it was
 * changed — untouched = the moment of saving (the server's own rule since 0328).
 */
export interface LiveMoment {
  day: string;
  time: string;
  dayTouched: boolean;
  timeTouched: boolean;
  setDay: (d: string) => void;
  setTime: (t: string) => void;
  /** back on the clock */
  reset: () => void;
  /** what to send: the day always; the hour only when typed */
  sent: { day: string; time: string | null };
}

export function nextMoment(prev: { day: string; time: string; dayTouched: boolean; timeTouched: boolean }, now: Date) {
  return {
    ...prev,
    day: prev.dayTouched ? prev.day : cairoTodayDay(),
    time: prev.timeTouched ? prev.time : cairoNowTime(now),
  };
}

export function useLiveMoment(initial?: { day?: string | null; time?: string | null }): LiveMoment {
  const [s, setS] = useState(() => ({
    day: initial?.day || cairoTodayDay(),
    time: initial?.time || cairoNowTime(),
    dayTouched: !!initial?.day && initial.day !== cairoTodayDay(),
    timeTouched: !!initial?.time,
  }));
  useEffect(() => {
    const t = setInterval(() => setS((p) => (p.dayTouched && p.timeTouched ? p : nextMoment(p, new Date()))), 15_000);
    return () => clearInterval(t);
  }, []);
  const setDay = useCallback((d: string) => setS((p) => ({ ...p, day: d, dayTouched: d !== cairoTodayDay() || p.dayTouched })), []);
  const setTime = useCallback((t: string) => setS((p) => ({ ...p, time: t, timeTouched: true })), []);
  const reset = useCallback(() => setS({ day: cairoTodayDay(), time: cairoNowTime(), dayTouched: false, timeTouched: false }), []);
  return { ...s, setDay, setTime, reset, sent: { day: s.day, time: s.timeTouched ? s.time : null } };
}

/**
 * The same for a form that keeps its date in its own state: while `touched` is false the value follows the clock.
 * Returns the current day every 15 s through `onTick`.
 */
export function useFollowClock(touched: boolean, onTick: (day: string, time: string) => void) {
  const cb = useRef(onTick);
  cb.current = onTick;   // always the latest state (what was touched since)
  useEffect(() => {
    if (touched) return;
    const t = setInterval(() => cb.current(cairoTodayDay(), cairoNowTime()), 15_000);
    return () => clearInterval(t);
  }, [touched]);
}
