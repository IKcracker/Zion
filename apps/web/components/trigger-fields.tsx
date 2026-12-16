"use client";

import { Checkbox, Field, Input, Select, Textarea } from "@zion/ui/components/form";
import { useState } from "react";
import type { AgentTrigger, EventTypeOption } from "@/lib/types";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * Trigger settings for the agent configuration form (ZION-090, ZION-091). Renders named inputs;
 * the Server Action assembles them and the API validates the result.
 */
export function TriggerFields({
  value,
  eventTypes,
  disabled,
}: {
  value: AgentTrigger;
  eventTypes: EventTypeOption[];
  disabled?: boolean;
}) {
  const [kind, setKind] = useState(value.kind);
  const [scheduleType, setScheduleType] = useState(value.schedule?.type ?? "interval");
  const [event, setEvent] = useState(value.event ?? eventTypes[0]?.id ?? "");
  const weekly = value.schedule?.type === "weekly" ? value.schedule : undefined;
  const filterKeys = eventTypes.find((e) => e.id === event)?.filters ?? [];

  return (
    <fieldset className="grid gap-4" disabled={disabled}>
      <Field label="Trigger" htmlFor="triggerKind" hint="Manual runs are always possible.">
        <Select
          id="triggerKind"
          name="triggerKind"
          value={kind}
          onChange={(e) => setKind(e.target.value as AgentTrigger["kind"])}
        >
          <option value="manual">Manual only</option>
          <option value="schedule">On a schedule</option>
          <option value="event">When an event happens</option>
        </Select>
      </Field>

      {kind === "schedule" && (
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Schedule" htmlFor="scheduleType">
            <Select
              id="scheduleType"
              name="scheduleType"
              value={scheduleType}
              onChange={(e) => setScheduleType(e.target.value as "interval" | "weekly")}
            >
              <option value="interval">Every N minutes</option>
              <option value="weekly">Weekly at a time</option>
            </Select>
          </Field>
          {scheduleType === "interval" ? (
            <Field label="Minutes between runs" htmlFor="scheduleMinutes" hint="15 to 10080.">
              <Input
                id="scheduleMinutes"
                name="scheduleMinutes"
                type="number"
                min={15}
                max={10080}
                defaultValue={value.schedule?.type === "interval" ? value.schedule.minutes : 60}
              />
            </Field>
          ) : (
            <>
              <Field label="Time (24-hour)" htmlFor="scheduleTime">
                <Input
                  id="scheduleTime"
                  name="scheduleTime"
                  type="time"
                  defaultValue={weekly?.time ?? "08:00"}
                />
              </Field>
              <Field
                label="Time zone"
                htmlFor="scheduleTimezone"
                hint="IANA name, e.g. Africa/Johannesburg."
              >
                <Input
                  id="scheduleTimezone"
                  name="scheduleTimezone"
                  defaultValue={weekly?.timezone ?? "UTC"}
                  maxLength={64}
                />
              </Field>
              <div className="flex flex-wrap items-center gap-3 md:col-span-2">
                {DAYS.map((day, i) => (
                  <label key={day} className="flex items-center gap-1.5 text-sm">
                    <Checkbox
                      name="scheduleDays"
                      value={i}
                      defaultChecked={weekly ? weekly.days.includes(i) : i >= 1 && i <= 5}
                    />
                    {day}
                  </label>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {kind === "event" && (
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Event" htmlFor="eventType">
            <Select
              id="eventType"
              name="eventType"
              value={event}
              onChange={(e) => setEvent(e.target.value)}
            >
              {eventTypes.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.label}
                </option>
              ))}
            </Select>
          </Field>
          {filterKeys.map((key) => (
            <Field
              key={`${event}:${key}`}
              label={`Only when ${key} is`}
              htmlFor={`filter.${key}`}
              hint="Optional. Separate alternatives with commas."
            >
              <Input
                id={`filter.${key}`}
                name={`filter.${key}`}
                defaultValue={value.event === event ? (value.filters?.[key] ?? "") : ""}
                maxLength={200}
              />
            </Field>
          ))}
        </div>
      )}

      {kind !== "manual" && (
        <Field
          label="Run input"
          htmlFor="triggerInput"
          hint={
            kind === "event"
              ? "Template, e.g. Ticket #{{event.number}}: {{event.subject}}. Empty passes the event data. Event data is treated as untrusted."
              : "The task for each scheduled run."
          }
        >
          <Textarea
            id="triggerInput"
            name="triggerInput"
            rows={3}
            maxLength={4000}
            defaultValue={value.input ?? ""}
          />
        </Field>
      )}
    </fieldset>
  );
}
