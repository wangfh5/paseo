import { useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import Terminal from "lucide-react-native/icons/terminal";
import { parseSshTransportUri } from "@getpaseo/protocol/ssh-transport";
import type { HostProfile } from "@/types/host-connection";
import { useHostMutations, useHosts } from "@/runtime/host-runtime";
import { Button } from "@/components/ui/button";
import { PressHighlight } from "@/components/ui/press-highlight";
import { Field, FormTextInput } from "@/components/ui/form-field";
import type { EditingTextInputHandle } from "@/components/ui/text-input";
import { getIsElectron, isWeb } from "@/constants/platform";
import { resolveHostRefusal, type HostRefusalPresentation } from "@/hosts/host-refusal";
import { HostRefusalInlineAlert } from "@/hosts/host-refusal-body";
import {
  DaemonConnectionTestError,
  getConnectionHelloRejection,
} from "@/utils/test-daemon-connection";
import { AdaptiveModalSheet, type SheetHeader } from "@/components/adaptive-modal-sheet";
import { useFetchQuery } from "@/data/query";
import { getDesktopHost, type DesktopSshConfigHost } from "@/desktop/host";

const FLEX_ONE_STYLE = { flex: 1 } as const;
const MAX_SSH_SUGGESTIONS = 6;

/** Accepts a bare ~/.ssh/config alias or user@host as well as an ssh:// URI. */
function toSshUri(value: string): string {
  return value.includes("://") ? value : `ssh://${value}`;
}

function filterSshConfigHosts(
  hosts: readonly DesktopSshConfigHost[],
  input: string,
): DesktopSshConfigHost[] {
  const query = input
    .trim()
    .replace(/^ssh:\/\//u, "")
    .toLowerCase();
  if (hosts.some((host) => host.alias.toLowerCase() === query)) return [];
  return hosts
    .filter((host) =>
      [host.alias, host.hostName, host.user].some((field) => field?.toLowerCase().includes(query)),
    )
    .slice(0, MAX_SSH_SUGGESTIONS);
}

interface SshSuggestionRowProps {
  host: DesktopSshConfigHost;
  disabled: boolean;
  onSelect: (alias: string) => void;
}

function SshSuggestionRow({ host, disabled, onSelect }: SshSuggestionRowProps) {
  const handlePress = useCallback(() => onSelect(host.alias), [host.alias, onSelect]);
  const detail = [host.user, host.hostName].filter(Boolean).join("@");
  return (
    <PressHighlight
      style={styles.suggestion}
      onPress={handlePress}
      disabled={disabled}
      accessibilityRole="button"
      testID={`remote-ssh-suggestion-${host.alias}`}
    >
      <Text style={styles.suggestionAlias} numberOfLines={1}>
        {host.alias}
      </Text>
      {detail ? (
        <Text style={styles.suggestionDetail} numberOfLines={1}>
          {detail}
        </Text>
      ) : null}
    </PressHighlight>
  );
}
const ThemedTerminal = withUnistyles(Terminal);

const styles = StyleSheet.create((theme) => ({
  suggestions: {
    alignSelf: "stretch",
    gap: theme.spacing[1],
  },
  suggestion: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    borderRadius: theme.borderRadius.lg,
    backgroundColor: theme.colors.surface2,
  },
  suggestionAlias: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.sm,
    fontWeight: "600",
  },
  suggestionDetail: {
    flex: 1,
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  helper: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
  actions: {
    flexDirection: "row",
    gap: theme.spacing[3],
    marginTop: theme.spacing[2],
  },
}));

export interface AddRemoteSshHostModalProps {
  visible: boolean;
  onClose: () => void;
  onCancel?: () => void;
  onSaved?: (result: {
    profile: HostProfile;
    serverId: string;
    hostname: string | null;
    isNewHost: boolean;
  }) => void;
}

export function AddRemoteSshHostModal({
  visible,
  onClose,
  onCancel,
  onSaved,
}: AddRemoteSshHostModalProps) {
  const { t } = useTranslation();
  const hosts = useHosts();
  const { probeAndUpsertRemoteSshConnection } = useHostMutations();
  const targetRef = useRef("");
  const passwordRef = useRef("");
  const inputRef = useRef<EditingTextInputHandle>(null);
  const passwordInputRef = useRef<EditingTextInputHandle>(null);
  const [isPasswordVisible, setIsPasswordVisible] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [targetText, setTargetText] = useState("");
  const listSshConfigHosts = getDesktopHost()?.ssh?.listConfigHosts;
  const { data: sshConfigHosts } = useFetchQuery({
    queryKey: ["desktop-ssh-config-hosts"],
    dataShape: "list",
    enabled: visible && Boolean(listSshConfigHosts),
    staleTimeMs: 30_000,
    retry: false,
    queryFn: () => listSshConfigHosts?.() ?? Promise.resolve([]),
  });
  const suggestions = useMemo(
    () => filterSshConfigHosts(sshConfigHosts ?? [], targetText),
    [sshConfigHosts, targetText],
  );
  const [refusalPresentation, setRefusalPresentation] = useState<HostRefusalPresentation | null>(
    null,
  );
  const header = useMemo<SheetHeader>(() => ({ title: t("pairing.remoteSsh.title") }), [t]);

  const clear = useCallback(() => {
    targetRef.current = "";
    setTargetText("");
    passwordRef.current = "";
    inputRef.current?.replaceText("");
    passwordInputRef.current?.replaceText("");
    setIsPasswordVisible(false);
    setErrorMessage("");
    setRefusalPresentation(null);
  }, []);

  const handleClose = useCallback(() => {
    if (isSaving) return;
    clear();
    onClose();
  }, [clear, isSaving, onClose]);

  const handleCancel = useCallback(() => {
    if (isSaving) return;
    clear();
    (onCancel ?? onClose)();
  }, [clear, isSaving, onCancel, onClose]);

  const handleSave = useCallback(async () => {
    if (isSaving) return;
    const rawTarget = targetRef.current.trim();
    if (!rawTarget) {
      setErrorMessage(t("pairing.remoteSsh.errors.targetRequired"));
      return;
    }

    let target: ReturnType<typeof parseSshTransportUri>;
    try {
      target = parseSshTransportUri(toSshUri(rawTarget));
    } catch {
      setErrorMessage(t("pairing.remoteSsh.errors.invalidTarget"));
      return;
    }

    let result: Awaited<ReturnType<typeof probeAndUpsertRemoteSshConnection>>;
    try {
      setIsSaving(true);
      setErrorMessage("");
      setRefusalPresentation(null);
      result = await probeAndUpsertRemoteSshConnection({
        ...target,
        password: passwordRef.current === "" ? undefined : passwordRef.current,
      });
    } catch (error) {
      const rejection = getConnectionHelloRejection(error);
      if (rejection) {
        setRefusalPresentation(
          resolveHostRefusal({
            rejection,
            hostName: target.host,
            t,
            canUpdateApp: getIsElectron(),
            canScanQr: !isWeb,
          }),
        );
        return;
      }
      const message =
        error instanceof DaemonConnectionTestError
          ? t("pairing.remoteSsh.errors.failedToConnect", { detail: error.message })
          : t("common.errors.unableToSave");
      setErrorMessage(message);
      return;
    } finally {
      setIsSaving(false);
    }

    clear();
    onSaved?.({
      ...result,
      isNewHost: !hosts.some((profile) => profile.serverId === result.serverId),
    });
    onClose();
  }, [clear, hosts, isSaving, onClose, onSaved, probeAndUpsertRemoteSshConnection, t]);
  const handleTargetChange = useCallback((value: string) => {
    targetRef.current = value;
    setTargetText(value);
  }, []);
  const handleSelectSuggestion = useCallback((alias: string) => {
    const value = `ssh://${alias}`;
    targetRef.current = value;
    setTargetText(value);
    inputRef.current?.replaceText(value);
    setErrorMessage("");
  }, []);
  const handlePasswordChange = useCallback((value: string) => {
    passwordRef.current = value;
  }, []);
  const handleSubmit = useCallback(() => void handleSave(), [handleSave]);

  return (
    <AdaptiveModalSheet
      header={header}
      visible={visible}
      onClose={handleClose}
      testID="add-remote-ssh-host-modal"
    >
      <Text style={styles.helper}>{t("pairing.remoteSsh.helper")}</Text>
      <Field
        label={t("pairing.remoteSsh.fields.target")}
        error={errorMessage}
        testID="remote-ssh-target"
      >
        <FormTextInput
          ref={inputRef}
          testID="remote-ssh-target-input"
          accessibilityLabel={t("pairing.remoteSsh.fields.target")}
          initialValue=""
          onChangeText={handleTargetChange}
          placeholder={
            sshConfigHosts?.length ? "ssh://user@host or ~/.ssh/config alias" : "ssh://user@host"
          }
          autoCapitalize="none"
          autoCorrect={false}
          editable={!isSaving}
          returnKeyType="done"
          onSubmitEditing={handleSubmit}
        />
        {suggestions.length > 0 ? (
          <View style={styles.suggestions} testID="remote-ssh-suggestions">
            {suggestions.map((host) => (
              <SshSuggestionRow
                key={host.alias}
                host={host}
                disabled={isSaving}
                onSelect={handleSelectSuggestion}
              />
            ))}
          </View>
        ) : null}
      </Field>
      <Field label={t("pairing.remoteSsh.fields.password")} testID="remote-ssh-password">
        <FormTextInput
          ref={passwordInputRef}
          testID="remote-ssh-password-input"
          accessibilityLabel={t("pairing.remoteSsh.fields.password")}
          initialValue=""
          onChangeText={handlePasswordChange}
          placeholder={t("pairing.remoteSsh.fields.optional")}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          revealable
          revealed={isPasswordVisible}
          onRevealedChange={setIsPasswordVisible}
          revealAccessibilityLabel={t("pairing.remoteSsh.passwordVisibility.show")}
          hideAccessibilityLabel={t("pairing.remoteSsh.passwordVisibility.hide")}
          revealTestID="remote-ssh-password-visibility-toggle"
          editable={!isSaving}
          returnKeyType="done"
          onSubmitEditing={handleSubmit}
        />
      </Field>
      {refusalPresentation ? (
        <HostRefusalInlineAlert presentation={refusalPresentation} testID="remote-ssh-refusal" />
      ) : null}
      <View style={styles.actions}>
        <Button
          style={FLEX_ONE_STYLE}
          variant="secondary"
          onPress={handleCancel}
          disabled={isSaving}
        >
          {t("pairing.remoteSsh.actions.cancel")}
        </Button>
        <Button
          style={FLEX_ONE_STYLE}
          onPress={handleSubmit}
          disabled={isSaving}
          leftIcon={ThemedTerminal}
          testID="remote-ssh-submit"
        >
          {isSaving
            ? t("pairing.remoteSsh.actions.connecting")
            : t("pairing.remoteSsh.actions.connect")}
        </Button>
      </View>
    </AdaptiveModalSheet>
  );
}
