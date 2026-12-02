"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type FormEvent } from "react";
import { ErrorAlert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmModal } from "@/components/ui/confirm-modal";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { Pagination } from "@/components/ui/pagination";
import { LoadingBlock } from "@/components/ui/spinner";
import { TBody, THead, Table, Td, Th, Tr } from "@/components/ui/table";
import { useToast } from "@/components/ui/toast";
import { guestContactsApi, queryKeys } from "@/lib/endpoints";
import { useQueryParams } from "@/lib/hooks/use-query-params";
import type { GuestContact } from "@/lib/types";
import { useFormat, useT } from "@/providers/locale-provider";

/**
 * /admin/guests (v1.24 part 3, SPEC.md §6.15): the guest directory "অতিথি তালিকা" for ADMIN and
 * SUPER_ADMIN — search, edit, merge two entries, delete. Shows email and phone (admins only; the API
 * answers 403 to everybody else). Changes never touch past meetings, PDFs or reports.
 */
export function GuestsAdmin() {
  const t = useT();
  const g = t.admin.guests;
  const { formatDateTime, formatNumber } = useFormat();
  const queryClient = useQueryClient();
  const toast = useToast();
  const { get, page, set } = useQueryParams();
  const search = get("q");
  const [typed, setTyped] = useState(search);
  const [selected, setSelected] = useState<GuestContact[]>([]);
  const [editing, setEditing] = useState<GuestContact | null>(null);
  const [removing, setRemoving] = useState<GuestContact | null>(null);
  const [merging, setMerging] = useState(false);
  const [keepId, setKeepId] = useState<string>("");

  // Search after a short pause.
  useEffect(() => {
    const timer = setTimeout(() => {
      if (typed.trim() !== search) set({ q: typed.trim() });
    }, 300);
    return () => clearTimeout(timer);
  }, [typed, search, set]);

  const list = useQuery({
    queryKey: queryKeys.guestContacts(search, page),
    queryFn: () => guestContactsApi.list(search, page),
    placeholderData: keepPreviousData,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["guest-contacts"] });

  const remove = useMutation({
    mutationFn: (id: string) => guestContactsApi.remove(id),
    onSuccess: async () => {
      toast.show(g.removed);
      setSelected((s) => s.filter((x) => x.id !== removing?.id));
      setRemoving(null);
      await refresh();
    },
  });
  const merge = useMutation({
    mutationFn: ({ keep, drop }: { keep: string; drop: string }) =>
      guestContactsApi.merge(keep, drop),
    onSuccess: async () => {
      toast.show(g.merged);
      setMerging(false);
      setSelected([]);
      await refresh();
    },
  });

  function toggle(c: GuestContact) {
    setSelected((s) =>
      s.some((x) => x.id === c.id)
        ? s.filter((x) => x.id !== c.id)
        : [...s, c].slice(-2), // at most two: the newest choice wins
    );
  }

  const dash = (v: string | null) => v || g.none;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-slate-900">{g.title}</h1>
        <p className="mt-1 text-sm text-slate-600">{g.intro}</p>
      </div>
      <Card>
        <div className="flex flex-wrap items-end gap-4 px-4 pt-4 sm:px-5">
          <div className="w-full max-w-md">
            <Input
              id="guest-search"
              label={g.search}
              placeholder={g.searchPlaceholder}
              value={typed}
              autoComplete="off"
              onChange={(e) => setTyped(e.target.value)}
            />
          </div>
          <div className="flex flex-wrap items-center gap-3 pb-1">
            <span className="text-sm text-slate-600" aria-live="polite">
              {selected.length > 0 ? g.selected(formatNumber(selected.length)) : g.mergeHint}
            </span>
            <Button
              size="sm"
              variant="secondary"
              disabled={selected.length !== 2}
              onClick={() => {
                merge.reset();
                setKeepId(selected[0]?.id ?? "");
                setMerging(true);
              }}
            >
              {g.mergeButton}
            </Button>
          </div>
        </div>
        {list.isPending ? (
          <LoadingBlock />
        ) : list.isError ? (
          <div className="p-4">
            <ErrorAlert error={list.error} onRetry={() => void list.refetch()} />
          </div>
        ) : list.data.items.length === 0 ? (
          <EmptyState title={g.empty} />
        ) : (
          <div aria-busy={list.isFetching} className="mt-4">
            <Table data-testid="guests-table">
              <THead>
                <tr>
                  <Th>
                    <span className="sr-only">{g.mergeButton}</span>
                  </Th>
                  <Th>{g.name}</Th>
                  <Th>{g.designation}</Th>
                  <Th>{g.organization}</Th>
                  <Th>{g.email}</Th>
                  <Th>{g.phone}</Th>
                  <Th>{g.uses}</Th>
                  <Th>{g.lastUsed}</Th>
                  <Th>{g.actions}</Th>
                </tr>
              </THead>
              <TBody>
                {list.data.items.map((c) => (
                  <Tr key={c.id} data-guest-row={c.id}>
                    <Td>
                      <input
                        type="checkbox"
                        className="size-4 accent-brand-700"
                        aria-label={g.select(c.name)}
                        checked={selected.some((x) => x.id === c.id)}
                        onChange={() => toggle(c)}
                      />
                    </Td>
                    <Td className="font-medium text-slate-900">{c.name}</Td>
                    <Td>{dash(c.designation)}</Td>
                    <Td>{dash(c.organization)}</Td>
                    <Td className="break-all">{dash(c.email)}</Td>
                    <Td>{dash(c.phone)}</Td>
                    <Td>{formatNumber(c.useCount)}</Td>
                    <Td className="whitespace-nowrap">
                      {c.lastUsedAt ? formatDateTime(c.lastUsedAt) : g.none}
                    </Td>
                    <Td>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          aria-label={`${g.edit}: ${c.name}`}
                          onClick={() => setEditing(c)}
                        >
                          {g.edit}
                        </Button>
                        <Button
                          size="sm"
                          variant="dismiss"
                          aria-label={`${g.remove}: ${c.name}`}
                          onClick={() => {
                            remove.reset();
                            setRemoving(c);
                          }}
                        >
                          {g.remove}
                        </Button>
                      </div>
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
            <Pagination
              page={list.data.page}
              totalPages={list.data.totalPages}
              onChange={(p) => set({ page: p })}
            />
          </div>
        )}
      </Card>

      {editing && (
        <EditGuestModal
          key={editing.id}
          contact={editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            toast.show(g.saved);
            setEditing(null);
            await refresh();
          }}
        />
      )}

      <ConfirmModal
        open={removing !== null}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && remove.mutate(removing.id)}
        title={g.removeTitle}
        confirmLabel={g.remove}
        cancelLabel={g.cancel}
        busy={remove.isPending}
        error={remove.error}
        danger
      >
        <p>{removing ? g.removeBody(removing.name) : null}</p>
      </ConfirmModal>

      <ConfirmModal
        open={merging}
        onClose={() => setMerging(false)}
        onConfirm={() => {
          const drop = selected.find((x) => x.id !== keepId);
          if (keepId && drop) merge.mutate({ keep: keepId, drop: drop.id });
        }}
        title={g.mergeTitle}
        confirmLabel={g.mergeButton}
        cancelLabel={g.cancel}
        busy={merge.isPending}
        error={merge.error}
        confirmDisabled={!keepId}
      >
        <fieldset className="space-y-2">
          <legend className="text-sm font-semibold text-slate-800">{g.mergeKeep}</legend>
          {selected.map((c) => (
            <label key={c.id} className="flex items-start gap-2 text-sm text-slate-800">
              <input
                type="radio"
                name="merge-keep"
                className="mt-1 size-4 accent-brand-700"
                checked={keepId === c.id}
                onChange={() => setKeepId(c.id)}
              />
              <span>
                <span className="font-medium">{c.name}</span>
                <span className="block text-xs text-slate-600">
                  {[c.designation, c.organization, c.email].filter(Boolean).join(" · ")}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
        <p className="mt-3 text-sm text-slate-700">{g.mergeBody}</p>
      </ConfirmModal>
    </div>
  );
}

function EditGuestModal({
  contact,
  onClose,
  onSaved,
}: {
  contact: GuestContact;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useT();
  const g = t.admin.guests;
  const [values, setValues] = useState({
    name: contact.name,
    designation: contact.designation ?? "",
    organization: contact.organization ?? "",
    email: contact.email ?? "",
    phone: contact.phone ?? "",
  });
  const save = useMutation({
    mutationFn: () =>
      guestContactsApi.update(contact.id, {
        name: values.name.trim(),
        designation: values.designation.trim() || null,
        organization: values.organization.trim() || null,
        email: values.email.trim() || null,
        phone: values.phone.trim() || null,
      }),
    onSuccess: onSaved,
  });
  const field = (key: keyof typeof values) => ({
    value: values[key],
    onChange: (e: { target: { value: string } }) =>
      setValues((v) => ({ ...v, [key]: e.target.value })),
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (values.name.trim() === "") return;
    save.mutate();
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={g.editTitle}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {g.cancel}
          </Button>
          <Button type="submit" form="guest-edit-form" loading={save.isPending}>
            {g.save}
          </Button>
        </>
      }
    >
      <form id="guest-edit-form" className="space-y-3" onSubmit={onSubmit} noValidate>
        <Input id="guest-edit-name" label={g.name} required maxLength={200} {...field("name")} />
        <Input
          id="guest-edit-designation"
          label={g.designation}
          maxLength={200}
          {...field("designation")}
        />
        <Input
          id="guest-edit-organization"
          label={g.organization}
          maxLength={200}
          {...field("organization")}
        />
        <Input
          id="guest-edit-email"
          type="email"
          label={g.email}
          maxLength={254}
          {...field("email")}
        />
        <Input id="guest-edit-phone" label={g.phone} maxLength={30} {...field("phone")} />
        {save.isError && <ErrorAlert error={save.error} />}
      </form>
    </Modal>
  );
}
