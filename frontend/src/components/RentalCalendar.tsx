/**
 * Pickup/return date picker for a rental request.
 *
 * One month at a time. Past days and days that are already booked are
 * disabled; the return day of a booking is part of the booking, so a booked
 * range blocks every day it covers, exactly like the overlap check on the
 * server. The first click chooses the pickup day, the second chooses the
 * return day; clicking an earlier day restarts the selection. The dialog
 * around this component owns the selection state, the validation and the
 * live total; this component only renders the grid and reports clicks.
 */

import { useState } from "react";
import type { BookedRange } from "../services/requests";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

const pad = (value: number): string => String(value).padStart(2, "0");

/** "2026-12" for a date string or a Date in Colombo time. */
const monthKey = (date: string | Date): string =>
  typeof date === "string"
    ? date.slice(0, 7)
    : new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Colombo", year: "numeric", month: "2-digit" }).format(date);

function shiftMonth(key: string, delta: number): string {
  const [year, month] = key.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}`;
}

function monthLabel(key: string): string {
  const [year, month] = key.split("-").map(Number);
  return new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" }).format(
    new Date(Date.UTC(year, month - 1, 1)),
  );
}

function dayLabel(day: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(`${day}T00:00:00Z`));
}

export function isBookedDay(day: string, booked: BookedRange[]): boolean {
  return booked.some((range) => day >= range.startDate && day <= range.endDate);
}

export function RentalCalendar({
  today,
  booked,
  startDate,
  endDate,
  onPick,
}: {
  /** Today in Colombo time, "YYYY-MM-DD". Days before it are disabled. */
  today: string;
  booked: BookedRange[];
  startDate: string;
  endDate: string;
  onPick: (day: string) => void;
}) {
  const [view, setView] = useState(() => monthKey(today));

  const currentMonth = monthKey(today);
  const maxMonth = shiftMonth(currentMonth, 6);
  const canPrevious = view > currentMonth;
  const canNext = view < maxMonth;

  const [year, month] = view.split("-").map(Number);
  const firstWeekday = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7; // Monday = 0
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();

  const cells: Array<string | null> = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, index) => `${view}-${pad(index + 1)}`),
  ];

  return (
    <div className="rental-calendar" aria-label="Choose pickup and return dates">
      <div className="rental-calendar-head">
        <button
          type="button"
          aria-label="Previous month"
          disabled={!canPrevious}
          onClick={() => canPrevious && setView(shiftMonth(view, -1))}
        >
          ‹
        </button>
        <strong aria-live="polite">{monthLabel(view)}</strong>
        <button
          type="button"
          aria-label="Next month"
          disabled={!canNext}
          onClick={() => canNext && setView(shiftMonth(view, 1))}
        >
          ›
        </button>
      </div>

      <div className="rental-calendar-grid" role="grid">
        {WEEKDAYS.map((weekday) => (
          <span className="weekday" key={weekday} role="columnheader">
            {weekday}
          </span>
        ))}
        {cells.map((day, index) => {
          if (!day) return <span key={`blank-${index}`} aria-hidden="true" />;

          const past = day < today;
          const isBooked = isBookedDay(day, booked);
          const disabled = past || isBooked;
          const isStart = day === startDate;
          const isEnd = day === endDate;
          const inRange =
            startDate !== "" && endDate !== "" && day > startDate && day < endDate;

          const classes = ["rental-day"];
          if (isBooked) classes.push("booked");
          if (past) classes.push("past");
          if (inRange) classes.push("in-range");
          if (isStart || isEnd) classes.push("selected");

          return (
            <button
              type="button"
              key={day}
              className={classes.join(" ")}
              disabled={disabled}
              aria-label={dayLabel(day)}
              aria-pressed={isStart || isEnd}
              title={isBooked ? "Already booked" : past ? "In the past" : undefined}
              onClick={() => onPick(day)}
            >
              {Number(day.slice(8, 10))}
            </button>
          );
        })}
      </div>
    </div>
  );
}