import { Camera } from 'expo-camera';
import * as Notifications from 'expo-notifications';
import {
  Room,
  RoomEvent,
  Track,
  VideoPresets,
  type LocalVideoTrack,
  type RemoteParticipant,
  type RemoteVideoTrack,
  type VideoTrack,
} from 'livekit-client';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import {
  AppState,
  PermissionsAndroid,
  Platform,
  type Permission,
} from 'react-native';

import { useAuth } from '@/providers/auth-provider';
import {
  getActiveCall,
  getActiveGroupCalls,
  rejectCallViaApi,
} from '@/services/api/calls.api';
import { resolveAndroidAudioRoute } from '@/services/calls/audio-routing-helpers';
import {
  isCurrentGroupCall,
  removeActiveGroupCall,
  upsertActiveGroupCall,
} from '@/services/calls/group-call-state';
import {
  getRingtoneMode,
  startIncomingCallRingtone,
  startOutgoingCallTone,
  stopAllCallTones,
  stopIncomingCallRingtone,
  stopOutgoingCallTone,
} from '@/services/calls/call-ringtone';
import {
  AndroidAudioTypePresets,
  AudioSession,
  registerGlobals,
} from '@/services/calls/livekit-native';
import {
  dismissIncomingCallNotification,
  displayFullScreenIncomingCall,
  registerAndroidForegroundCallService,
  startActiveCallForegroundNotification,
  stopActiveCallForegroundNotification,
  subscribeNativeCallEvents,
  syncNativeCallRuntimeConfig,
  type NativeCallIncomingPayload,
} from '@/services/calls/native-call-service';
import {
  dismissPresentedCallNotifications,
  extractCallNotificationFromResponse,
} from '@/services/notifications/push-notifications';
import {
  connectMobileSocket,
  emitCallAccept,
  emitCallBusy,
  emitCallCancel,
  emitCallConnected,
  emitCallEnd,
  emitCallInitiate,
  emitCallReject,
  emitCallRinging,
  emitGroupCallCamera,
  emitGroupCallEnd,
  emitGroupCallJoin,
  emitGroupCallLeave,
  emitGroupCallMute,
  emitGroupCallStart,
  getSocket,
  SOCKET_EVENTS,
  setSocketCallActive,
  type CallAcceptedEventPayload,
  type CallIncomingPayload,
  type CallParticipantDisconnectedPayload,
  type CallStateEventPayload,
  type GroupCallEndedPayload,
  type GroupCallIncomingPayload,
  type GroupCallParticipantUpdatePayload,
} from '@/services/socket';
import type {
  ActiveGroupCallSummary,
  CallParticipantProfile,
  CallRecord,
  CallType,
  CallUiState,
} from '@/types/chat';

let globalsRegistered = false;

function ensureLiveKitGlobals() {
  if (Platform.OS !== 'web' && !globalsRegistered) {
    registerGlobals();
    globalsRegistered = true;
  }
}

async function requestCallPermissions(callType: CallType): Promise<boolean> {
  if (Platform.OS === 'android') {
    const permissions: Permission[] = [
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
    ];
    if (callType === 'video') {
      permissions.push(PermissionsAndroid.PERMISSIONS.CAMERA);
    }
    const results = await PermissionsAndroid.requestMultiple(permissions);
    const micGranted =
      results[PermissionsAndroid.PERMISSIONS.RECORD_AUDIO] ===
      PermissionsAndroid.RESULTS.GRANTED;
    const camGranted =
      callType === 'audio' ||
      results[PermissionsAndroid.PERMISSIONS.CAMERA] ===
        PermissionsAndroid.RESULTS.GRANTED;
    return micGranted && camGranted;
  }

  const mic = await Camera.requestMicrophonePermissionsAsync();
  if (!mic.granted) return false;
  if (callType === 'video') {
    const cam = await Camera.requestCameraPermissionsAsync();
    return cam.granted;
  }
  return true;
}

async function selectOutputRoute(speakerOn: boolean) {
  if (Platform.OS === 'web') return;
  try {
    if (Platform.OS === 'android') {
      const available = await AudioSession.getAudioOutputs().catch(() => []);
      const target = resolveAndroidAudioRoute(speakerOn, available);
      await AudioSession.selectAudioOutput(target);
    } else {
      await AudioSession.selectAudioOutput(speakerOn ? 'force_speaker' : 'default');
    }
  } catch {
    // Some devices/emulators may not expose all output routes
  }
}

function getReasonLabel(reason?: string, fallback = 'Call ended'): string {
  switch (reason) {
    case 'rejected':
      return 'Call declined';
    case 'cancelled':
      return 'Call cancelled';
    case 'busy':
      return 'User is busy';
    case 'missed':
    case 'timeout':
      return 'No answer';
    case 'failed':
      return 'Connection failed';
    default:
      return fallback;
  }
}

export type StartCallParams = {
  conversationId: string;
  callType: CallType;
  peer: CallParticipantProfile;
};

export type GroupCallUiState =
  | 'idle'
  | 'ringing'
  | 'connecting'
  | 'connected'
  | 'ended';

type CallContextValue = {
  callState: CallUiState;
  callType: CallType;
  activeCall: CallRecord | null;
  peer: CallParticipantProfile | null;
  localVideoTrack: VideoTrack | null;
  remoteVideoTrack: VideoTrack | null;
  isMuted: boolean;
  isVideoEnabled: boolean;
  isSpeakerOn: boolean;
  isFrontCamera: boolean;
  durationSeconds: number;
  endReason: string | null;
  error: string | null;
  startCall: (params: StartCallParams) => Promise<void>;
  acceptCall: () => Promise<void>;
  rejectCall: () => Promise<void>;
  endCall: () => Promise<void>;
  toggleMute: () => Promise<void>;
  toggleVideo: () => Promise<void>;
  switchCamera: () => Promise<void>;
  toggleSpeaker: () => Promise<void>;
  dismissEnded: () => void;
  groupCallUiState: GroupCallUiState;
  groupCallSummary: ActiveGroupCallSummary | null;
  groupIncomingCaller: CallParticipantProfile | null;
  groupRemoteVideoTracks: Record<string, VideoTrack>;
  activeGroupCallsByConversation: Record<string, ActiveGroupCallSummary>;
  startGroupCall: (conversationId: string, callType: CallType) => Promise<void>;
  joinGroupCall: (payload: {
    callId?: string;
    conversationId?: string;
  }) => Promise<void>;
  declineIncomingGroupCall: () => void;
  leaveGroupCall: () => Promise<void>;
  endGroupCall: () => Promise<void>;
};

const CallContext = createContext<CallContextValue | null>(null);

export function CallProvider({ children }: PropsWithChildren) {
  const { isAuthenticated, session } = useAuth();
  const currentUserId = session?.user?.id ?? null;

  const [callState, setCallState] = useState<CallUiState>('idle');
  const [callType, setCallType] = useState<CallType>('audio');
  const [activeCall, setActiveCall] = useState<CallRecord | null>(null);
  const [peer, setPeer] = useState<CallParticipantProfile | null>(null);
  const [localVideoTrack, setLocalVideoTrack] = useState<VideoTrack | null>(null);
  const [remoteVideoTrack, setRemoteVideoTrack] = useState<VideoTrack | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoEnabled, setIsVideoEnabled] = useState(false);
  const [isSpeakerOn, setIsSpeakerOn] = useState(false);
  const [isFrontCamera, setIsFrontCamera] = useState(true);
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [endReason, setEndReason] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isAppActive, setIsAppActive] = useState(
    () => AppState.currentState === 'active'
  );

  const [groupCallUiState, setGroupCallUiState] =
    useState<GroupCallUiState>('idle');
  const [groupCallSummary, setGroupCallSummary] =
    useState<ActiveGroupCallSummary | null>(null);
  const [groupIncomingCaller, setGroupIncomingCaller] =
    useState<CallParticipantProfile | null>(null);
  const [groupRemoteVideoTracks, setGroupRemoteVideoTracks] = useState<
    Record<string, VideoTrack>
  >({});
  const [activeGroupCallsByConversation, setActiveGroupCallsByConversation] =
    useState<Record<string, ActiveGroupCallSummary>>({});

  const peerRef = useRef<CallParticipantProfile | null>(null);
  const callStateRef = useRef<CallUiState>('idle');
  const activeCallRef = useRef<CallRecord | null>(null);
  const groupCallUiStateRef = useRef<GroupCallUiState>('idle');
  const groupCallSummaryRef = useRef<ActiveGroupCallSummary | null>(null);
  const roomRef = useRef<Room | null>(null);
  const audioStartedRef = useRef(false);
  const durationTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const frontCameraRef = useRef(true);
  const handledCallNotifIdsRef = useRef<Set<string>>(new Set());
  const acceptingCallIdRef = useRef<string | null>(null);
  const isMountedRef = useRef(true);
  const sessionEpochRef = useRef(0);
  // Distinguishes the group-call initiator (plays the outgoing tone while
  // waiting for participants) from a joiner (no outgoing tone). Set only
  // by startGroupCall/joinGroupCall.
  const groupCallInitiatedByMeRef = useRef(false);

  useEffect(() => {
    peerRef.current = peer;
    callStateRef.current = callState;
    activeCallRef.current = activeCall;
    groupCallUiStateRef.current = groupCallUiState;
    groupCallSummaryRef.current = groupCallSummary;
  }, [activeCall, callState, groupCallSummary, groupCallUiState, peer]);

  useEffect(() => {
    setSocketCallActive(
      callState !== 'idle' || groupCallUiState !== 'idle'
    );
  }, [callState, groupCallUiState]);

  useEffect(() => {
    const shouldRing =
      (callState === 'ringing' || groupCallUiState === 'ringing') &&
      (Platform.OS !== 'android' || isAppActive);
    if (shouldRing) {
      void startIncomingCallRingtone();
    } else {
      void stopIncomingCallRingtone();
    }
  }, [callState, groupCallUiState, isAppActive]);

  // Outgoing ringback tone: 1-to-1 while 'calling' (recipient has not
  // answered yet), group only for the initiator while 'connecting'
  // (joining an ongoing group call plays no outgoing tone). Every exit
  // from those states — answered ('connecting'/'connected'), rejected,
  // cancelled, busy, ended/disconnected — stops the tone via this
  // effect, and start/stop are single-instance in the tone service.
  useEffect(() => {
    const shouldRingOutgoing =
      callState === 'calling' ||
      (groupCallUiState === 'connecting' &&
        groupCallInitiatedByMeRef.current);
    if (shouldRingOutgoing) {
      void startOutgoingCallTone();
    } else {
      void stopOutgoingCallTone();
    }
  }, [callState, groupCallUiState]);

  const clearTimers = useCallback(() => {
    if (durationTimerRef.current) {
      clearInterval(durationTimerRef.current);
      durationTimerRef.current = null;
    }
    if (resetTimerRef.current) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
  }, []);

  const teardownMediaAndTimers = useCallback(async () => {
    clearTimers();

    const room = roomRef.current;
    roomRef.current = null;
    if (room) {
      try {
        room.localParticipant?.trackPublications?.forEach((pub) => {
          try {
            pub.track?.stop();
          } catch {
            // Ignore track stop errors
          }
        });
      } catch {
        // Ignore publication iteration errors
      }
      try {
        room.removeAllListeners();
        await room.disconnect();
      } catch {
        // Ignore disconnect errors
      }
    }

    if (audioStartedRef.current && Platform.OS !== 'web') {
      audioStartedRef.current = false;
      try {
        await AudioSession.stopAudioSession();
      } catch {
        // Ignore stop errors
      }
    }

    void stopIncomingCallRingtone();
    void stopOutgoingCallTone();
    void stopActiveCallForegroundNotification();
    void dismissIncomingCallNotification();
    void dismissPresentedCallNotifications(
      activeCallRef.current?.id ?? groupCallSummaryRef.current?.callId ?? null
    );
  }, [clearTimers]);

  const cleanupMedia = useCallback(async () => {
    await teardownMediaAndTimers();
    if (isMountedRef.current) {
      setLocalVideoTrack(null);
      setRemoteVideoTrack(null);
      setGroupRemoteVideoTracks({});
    }
  }, [teardownMediaAndTimers]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      sessionEpochRef.current += 1;
      acceptingCallIdRef.current = null;
      setSocketCallActive(false);
      void teardownMediaAndTimers();
    };
  }, [teardownMediaAndTimers]);

  const resetToIdle = useCallback(() => {
    clearTimers();
    acceptingCallIdRef.current = null;
    setCallState('idle');
    setActiveCall(null);
    setPeer(null);
    setIsMuted(false);
    setIsVideoEnabled(false);
    setIsSpeakerOn(false);
    setIsFrontCamera(true);
    frontCameraRef.current = true;
    setDurationSeconds(0);
    setEndReason(null);
    setError(null);
  }, [clearTimers]);

  const finishCall = useCallback(
    async (reasonText: string, errorMessage: string | null = null) => {
      acceptingCallIdRef.current = null;
      await cleanupMedia();
      if (resetTimerRef.current) {
        clearTimeout(resetTimerRef.current);
      }
      setCallState('ended');
      setEndReason(reasonText);
      setError(errorMessage);
      resetTimerRef.current = setTimeout(() => {
        resetToIdle();
      }, 1800);
    },
    [cleanupMedia, resetToIdle]
  );

  const syncTracksFromRoom = useCallback((room: Room) => {
    const localPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
    const localTrack =
      localPub?.videoTrack && !localPub.isMuted
        ? (localPub.videoTrack as LocalVideoTrack)
        : null;
    setLocalVideoTrack(localTrack);

    let nextRemoteTrack: RemoteVideoTrack | null = null;
    const remoteMap: Record<string, VideoTrack> = {};
    room.remoteParticipants.forEach((participant: RemoteParticipant) => {
      const pub = participant.getTrackPublication(Track.Source.Camera);
      if (pub?.videoTrack && pub.isSubscribed && !pub.isMuted) {
        const track = pub.videoTrack as RemoteVideoTrack;
        if (!nextRemoteTrack) nextRemoteTrack = track;
        if (participant.identity) {
          remoteMap[participant.identity] = track;
        }
      }
    });
    setRemoteVideoTrack(nextRemoteTrack);
    setGroupRemoteVideoTracks(remoteMap);
  }, []);

  const connectToLiveKit = useCallback(
    async (livekitUrl: string, token: string, type: CallType, callId: string) => {
      const epoch = sessionEpochRef.current;
      const isStale = () => !isMountedRef.current || sessionEpochRef.current !== epoch;
      try {
        ensureLiveKitGlobals();
        await cleanupMedia();
        if (isStale()) return;

        const defaultSpeaker = type === 'video';
        setIsSpeakerOn(defaultSpeaker);

        if (Platform.OS !== 'web') {
          // Ensure any ringtone/ringback expo-audio mode reset completes before
          // LiveKit configures MODE_IN_COMMUNICATION + earpiece routing.
          await stopAllCallTones();
          if (isStale()) return;
          await AudioSession.configureAudio({
            android: {
              audioTypeOptions: AndroidAudioTypePresets.communication,
              preferredOutputList: defaultSpeaker
                ? ['bluetooth', 'headset', 'speaker', 'earpiece']
                : ['bluetooth', 'headset', 'earpiece', 'speaker'],
            },
            ios: {
              defaultOutput: defaultSpeaker ? 'speaker' : 'earpiece',
            },
          });
          if (isStale()) return;
          await AudioSession.startAudioSession();
          audioStartedRef.current = true;
          if (isStale()) {
            await teardownMediaAndTimers();
            return;
          }
          if (!defaultSpeaker) {
            await selectOutputRoute(false);
            if (isStale()) {
              await teardownMediaAndTimers();
              return;
            }
          }
        }

        const room = new Room({
          adaptiveStream: true,
          dynacast: true,
          videoCaptureDefaults: {
            resolution: VideoPresets.h720.resolution,
          },
        });
        roomRef.current = room;

        const handleTrackChange = () => {
          if (!isStale() && roomRef.current === room) {
            syncTracksFromRoom(room);
          }
        };

        room.on(RoomEvent.TrackSubscribed, handleTrackChange);
        room.on(RoomEvent.TrackUnsubscribed, handleTrackChange);
        room.on(RoomEvent.TrackMuted, handleTrackChange);
        room.on(RoomEvent.TrackUnmuted, handleTrackChange);
        room.on(RoomEvent.LocalTrackPublished, handleTrackChange);
        room.on(RoomEvent.LocalTrackUnpublished, handleTrackChange);
        room.on(RoomEvent.ParticipantConnected, handleTrackChange);
        room.on(RoomEvent.ParticipantDisconnected, () => {
          handleTrackChange();
        });
        room.on(RoomEvent.Disconnected, () => {
          if (
            !isStale() &&
            roomRef.current === room &&
            (callStateRef.current === 'connecting' ||
              callStateRef.current === 'connected')
          ) {
            void finishCall('Call ended');
          }
        });

        await room.connect(livekitUrl, token);
        if (isStale()) {
          await teardownMediaAndTimers();
          return;
        }

        await room.localParticipant.setMicrophoneEnabled(true);
        if (isStale()) {
          await teardownMediaAndTimers();
          return;
        }
        setIsMuted(false);

        if (type === 'video') {
          await room.localParticipant.setCameraEnabled(true);
          if (isStale()) {
            await teardownMediaAndTimers();
            return;
          }
          setIsVideoEnabled(true);
        } else {
          setIsVideoEnabled(false);
        }

        syncTracksFromRoom(room);
        setCallState('connected');
        setDurationSeconds(0);
        void dismissIncomingCallNotification();
        void startActiveCallForegroundNotification({
          callId,
          peerName: peerRef.current?.name || 'beeSky User',
          callType: type,
        });

        if (durationTimerRef.current) {
          clearInterval(durationTimerRef.current);
        }
        durationTimerRef.current = setInterval(() => {
          setDurationSeconds((prev) => prev + 1);
        }, 1000);

        void emitCallConnected(callId);
      } catch (err) {
        if (isStale()) {
          await teardownMediaAndTimers();
          return;
        }
        const message =
          err instanceof Error ? err.message : 'Failed to connect call media.';
        void emitCallEnd(callId, 'failed');
        await finishCall('Connection failed', message);
      }
    },
    [cleanupMedia, finishCall, syncTracksFromRoom, teardownMediaAndTimers]
  );

  useEffect(() => {
    if (!isAuthenticated || !currentUserId) {
      const timer = setTimeout(() => {
        void cleanupMedia().then(resetToIdle);
      }, 0);
      return () => {
        clearTimeout(timer);
      };
    }

    let cancelled = false;

    const attachSocketListeners = async () => {
      const socket = getSocket() ?? (await connectMobileSocket());
      if (!socket || cancelled) return;

      const onIncoming = (payload: CallIncomingPayload) => {
        if (!payload?.call?.id) return;
        if (activeCallRef.current?.id === payload.call.id) return;
        if (callStateRef.current !== 'idle') {
          void emitCallBusy(payload.call.id);
          return;
        }
        clearTimers();
        setActiveCall(payload.call);
        setPeer(payload.caller);
        setCallType(payload.call.callType);
        setCallState('ringing');
        setIsMuted(false);
        setIsVideoEnabled(payload.call.callType === 'video');
        setIsSpeakerOn(payload.call.callType === 'video');
        setError(null);
        setEndReason(null);
        if (AppState.currentState !== 'active') {
          void displayFullScreenIncomingCall({
            callId: payload.call.id,
            conversationId: payload.call.conversationId,
            callerId: payload.caller?.id ?? payload.call.callerId,
            callerName: payload.caller?.name || 'beeSky User',
            callerUsername: payload.caller?.username ?? null,
            callerAvatarUrl: payload.caller?.avatarUrl,
            callType: payload.call.callType,
          });
        }
        void emitCallRinging(payload.call.id);
      };

      const onRinging = (payload: CallStateEventPayload) => {
        if (
          activeCallRef.current?.id === payload.callId &&
          payload.call
        ) {
          setActiveCall(payload.call);
        }
      };

      const onAccepted = (payload: CallAcceptedEventPayload) => {
        if (activeCallRef.current?.id !== payload.callId) return;
        // Answered: stop the outgoing tone immediately, before LiveKit
        // starts its own audio session in connectToLiveKit.
        void stopOutgoingCallTone();
        setActiveCall(payload.call);
        setCallState('connecting');
        void connectToLiveKit(
          payload.livekitUrl,
          payload.token,
          payload.call.callType,
          payload.callId
        );
      };

      const onRejected = (payload: CallStateEventPayload) => {
        if (activeCallRef.current?.id !== payload.callId) return;
        void finishCall('Call declined');
      };

      const onCancelled = (payload: CallStateEventPayload) => {
        if (activeCallRef.current?.id !== payload.callId) return;
        void finishCall('Call cancelled');
      };

      const onBusy = (payload: CallStateEventPayload) => {
        if (activeCallRef.current?.id !== payload.callId) return;
        void finishCall('User is busy');
      };

      const onEnded = (payload: CallStateEventPayload) => {
        if (activeCallRef.current?.id !== payload.callId) return;
        void finishCall(getReasonLabel(payload.reason));
      };

      const onParticipantDisconnected = (
        payload: CallParticipantDisconnectedPayload
      ) => {
        if (activeCallRef.current?.id !== payload.callId) return;
        if (payload.userId !== currentUserId) {
          void finishCall('Call ended');
        }
      };

      socket.on(SOCKET_EVENTS.CALL_INCOMING, onIncoming);
      socket.on(SOCKET_EVENTS.CALL_RINGING, onRinging);
      socket.on(SOCKET_EVENTS.CALL_ACCEPTED, onAccepted);
      socket.on(SOCKET_EVENTS.CALL_REJECTED, onRejected);
      socket.on(SOCKET_EVENTS.CALL_CANCELLED, onCancelled);
      socket.on(SOCKET_EVENTS.CALL_BUSY, onBusy);
      socket.on(SOCKET_EVENTS.CALL_ENDED, onEnded);
      socket.on(
        SOCKET_EVENTS.CALL_PARTICIPANT_DISCONNECTED,
        onParticipantDisconnected
      );

      const onGroupCallIncoming = (payload: GroupCallIncomingPayload) => {
        if (!payload?.summary?.callId) return;
        setActiveGroupCallsByConversation((prev) =>
          upsertActiveGroupCall(prev, payload.summary)
        );
        if (
          callStateRef.current === 'idle' &&
          groupCallUiStateRef.current === 'idle'
        ) {
          setGroupCallSummary(payload.summary);
          setGroupIncomingCaller(payload.caller);
          setCallType(payload.summary.callType);
          setGroupCallUiState('ringing');
          setError(null);
          if (AppState.currentState !== 'active') {
            void displayFullScreenIncomingCall({
              callId: payload.summary.callId,
              conversationId: payload.summary.conversationId,
              callerId: payload.caller?.id ?? payload.summary.callerId,
              callerName: payload.caller?.name || 'Group Call',
              callerUsername: payload.caller?.username ?? null,
              callerAvatarUrl: payload.caller?.avatarUrl,
              callType: payload.summary.callType,
              isGroup: true,
            });
          }
        }
      };

      const onGroupParticipantUpdate = (
        payload: GroupCallParticipantUpdatePayload
      ) => {
        if (!payload?.conversationId) return;
        if (payload.summary) {
          setActiveGroupCallsByConversation((prev) =>
            upsertActiveGroupCall(prev, payload.summary!)
          );
        } else {
          setActiveGroupCallsByConversation((prev) =>
            removeActiveGroupCall(prev, payload.conversationId)
          );
        }
        if (!isCurrentGroupCall(groupCallSummaryRef.current, payload.callId)) {
          return;
        }
        if (payload.summary) {
          setGroupCallSummary(payload.summary);
          return;
        }
        void cleanupMedia().then(() => {
          if (!isMountedRef.current) return;
          setGroupCallUiState('idle');
          setGroupCallSummary(null);
          setGroupIncomingCaller(null);
          setDurationSeconds(0);
        });
      };

      const onGroupCallEnd = (payload: GroupCallEndedPayload) => {
        if (payload?.conversationId) {
          setActiveGroupCallsByConversation((prev) =>
            removeActiveGroupCall(prev, payload.conversationId)
          );
        }
        if (isCurrentGroupCall(groupCallSummaryRef.current, payload.callId)) {
          void cleanupMedia().then(() => {
            if (!isMountedRef.current) return;
            setGroupCallUiState('idle');
            setGroupCallSummary(null);
            setGroupIncomingCaller(null);
            setDurationSeconds(0);
          });
        }
      };

      socket.on(SOCKET_EVENTS.GROUP_CALL_INCOMING, onGroupCallIncoming);
      socket.on(
        SOCKET_EVENTS.GROUP_CALL_PARTICIPANT_UPDATE,
        onGroupParticipantUpdate
      );
      socket.on(SOCKET_EVENTS.GROUP_CALL_END, onGroupCallEnd);

      return () => {
        socket.off(SOCKET_EVENTS.CALL_INCOMING, onIncoming);
        socket.off(SOCKET_EVENTS.CALL_RINGING, onRinging);
        socket.off(SOCKET_EVENTS.CALL_ACCEPTED, onAccepted);
        socket.off(SOCKET_EVENTS.CALL_REJECTED, onRejected);
        socket.off(SOCKET_EVENTS.CALL_CANCELLED, onCancelled);
        socket.off(SOCKET_EVENTS.CALL_BUSY, onBusy);
        socket.off(SOCKET_EVENTS.CALL_ENDED, onEnded);
        socket.off(
          SOCKET_EVENTS.CALL_PARTICIPANT_DISCONNECTED,
          onParticipantDisconnected
        );
        socket.off(SOCKET_EVENTS.GROUP_CALL_INCOMING, onGroupCallIncoming);
        socket.off(
          SOCKET_EVENTS.GROUP_CALL_PARTICIPANT_UPDATE,
          onGroupParticipantUpdate
        );
        socket.off(SOCKET_EVENTS.GROUP_CALL_END, onGroupCallEnd);
      };
    };

    let detach: (() => void) | undefined;
    void attachSocketListeners().then((cleanup) => {
      detach = cleanup;
    });

    return () => {
      cancelled = true;
      detach?.();
    };
  }, [
    cleanupMedia,
    clearTimers,
    connectToLiveKit,
    currentUserId,
    finishCall,
    isAuthenticated,
    resetToIdle,
  ]);

  const startCall = useCallback(
    async ({ conversationId, callType: nextType, peer: targetPeer }: StartCallParams) => {
      if (callStateRef.current !== 'idle') return;
      const epoch = sessionEpochRef.current;
      const isStale = () => !isMountedRef.current || sessionEpochRef.current !== epoch;

      const granted = await requestCallPermissions(nextType);
      if (isStale()) return;
      if (!granted) {
        setPeer(targetPeer);
        setCallType(nextType);
        await finishCall(
          'Permission required',
          nextType === 'video'
            ? 'Microphone and camera permissions are required for video calls.'
            : 'Microphone permission is required for audio calls.'
        );
        return;
      }

      clearTimers();
      setPeer(targetPeer);
      setCallType(nextType);
      setCallState('calling');
      setIsMuted(false);
      setIsVideoEnabled(nextType === 'video');
      setIsSpeakerOn(nextType === 'video');
      setError(null);
      setEndReason(null);

      await connectMobileSocket();
      if (isStale()) return;
      const ack = await emitCallInitiate(conversationId, nextType);
      if (isStale()) {
        if (ack.ok && ack.data?.id) {
          void emitCallCancel(ack.data.id);
        }
        return;
      }
      if (!ack.ok || !ack.data) {
        await finishCall(
          'Call failed',
          ack.error || 'Could not start call.'
        );
        return;
      }

      setActiveCall(ack.data);
    },
    [clearTimers, finishCall]
  );

  const acceptCall = useCallback(async () => {
    const call = activeCallRef.current;
    if (!call || callStateRef.current !== 'ringing') return;
    if (acceptingCallIdRef.current === call.id) return;
    acceptingCallIdRef.current = call.id;
    const epoch = sessionEpochRef.current;
    const isStale = () => !isMountedRef.current || sessionEpochRef.current !== epoch;
    void stopIncomingCallRingtone();
    void dismissIncomingCallNotification(call.id);

    const granted = await requestCallPermissions(call.callType);
    if (isStale()) return;
    if (!granted) {
      void emitCallReject(call.id);
      await finishCall(
        'Permission required',
        call.callType === 'video'
          ? 'Microphone and camera permissions are required for video calls.'
          : 'Microphone permission is required for audio calls.'
      );
      return;
    }

    setCallState('connecting');
    await connectMobileSocket();
    if (isStale()) return;
    const ack = await emitCallAccept(call.id);
    if (isStale()) {
      if (ack.ok && ack.data) {
        void emitCallEnd(ack.data.call.id, 'completed');
      }
      return;
    }
    if (!ack.ok || !ack.data) {
      const isEndedError = /not found|ended|no longer ringing|cancelled/i.test(
        ack.error ?? ''
      );
      await finishCall(
        isEndedError ? 'Call ended' : 'Call failed',
        isEndedError ? null : ack.error || 'Could not accept call.'
      );
      return;
    }

    setActiveCall(ack.data.call);
    await connectToLiveKit(
      ack.data.livekitUrl,
      ack.data.token,
      ack.data.call.callType,
      ack.data.call.id
    );
  }, [connectToLiveKit, finishCall]);

  const syncActiveIncomingCall = useCallback(async () => {
    if (!isAuthenticated || !currentUserId) {
      return;
    }
    try {
      const activeGroups = await getActiveGroupCalls().catch(() => []);
      const groupMap: Record<string, ActiveGroupCallSummary> = {};
      for (const g of activeGroups) {
        groupMap[g.conversationId] = g;
      }
      setActiveGroupCallsByConversation(groupMap);

      const currentGroupCall = groupCallSummaryRef.current;
      if (currentGroupCall && groupCallUiStateRef.current !== 'idle') {
        const refreshedGroupCall = activeGroups.find(
          (groupCall) => groupCall.callId === currentGroupCall.callId
        );
        if (!refreshedGroupCall) {
          await cleanupMedia();
          setGroupCallUiState('idle');
          setGroupCallSummary(null);
          setGroupIncomingCaller(null);
          setDurationSeconds(0);
        } else {
          setGroupCallSummary(refreshedGroupCall);
        }
      }

      if (
        callStateRef.current !== 'idle' &&
        callStateRef.current !== 'ringing'
      ) {
        return;
      }
      const active = await getActiveCall();
      const isStillRinging =
        active &&
        active.receiverId === currentUserId &&
        active.status === 'ringing';
      if (!isStillRinging) {
        if (callStateRef.current === 'ringing') {
          // Ringing when we left, but the call has since ended,
          // been cancelled or declined: clear the stale ringing UI
          // and any presented call notifications.
          await cleanupMedia();
          resetToIdle();
          setGroupCallUiState('idle');
          setGroupCallSummary(null);
          setGroupIncomingCaller(null);
        }
        return;
      }
      if (
        callStateRef.current === 'ringing' &&
        activeCallRef.current?.id === active.id
      ) {
        return;
      }
      clearTimers();
      setActiveCall(active);
      setPeer(
        active.caller ?? {
          id: active.callerId,
          name: 'beeSky User',
          username: null,
          avatarUrl: null,
        }
      );
      setCallType(active.callType);
      setCallState('ringing');
      setIsMuted(false);
      setIsVideoEnabled(active.callType === 'video');
      setIsSpeakerOn(active.callType === 'video');
      setError(null);
      setEndReason(null);
      await connectMobileSocket();
      void emitCallRinging(active.id);
    } catch {
      // Non-fatal: active call sync can fail while offline
    }
  }, [cleanupMedia, clearTimers, currentUserId, isAuthenticated, resetToIdle]);

  useEffect(() => {
    if (!isAuthenticated || !currentUserId) return;

    void syncNativeCallRuntimeConfig({});
    void getRingtoneMode()
      .then((mode) => syncNativeCallRuntimeConfig({ ringtoneMode: mode }))
      .catch(() => {});
    const initTimer = setTimeout(() => {
      void syncActiveIncomingCall();
    }, 0);

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      const active = nextState === 'active';
      setIsAppActive(active);
      if (active) {
        void dismissIncomingCallNotification(activeCallRef.current?.id ?? null);
        void connectMobileSocket();
        void syncActiveIncomingCall();
      } else if (
        Platform.OS === 'android' &&
        callStateRef.current === 'ringing' &&
        activeCallRef.current
      ) {
        const call = activeCallRef.current;
        const caller = peerRef.current;
        void displayFullScreenIncomingCall({
          callId: call.id,
          conversationId: call.conversationId,
          callerId: caller?.id ?? call.callerId,
          callerName: caller?.name || 'beeSky User',
          callerUsername: caller?.username ?? null,
          callerAvatarUrl: caller?.avatarUrl ?? null,
          callType: call.callType,
        });
      }
    });

    return () => {
      clearTimeout(initTimer);
      appStateSub.remove();
    };
  }, [currentUserId, isAuthenticated, syncActiveIncomingCall]);

  useEffect(() => {
    if (!isAuthenticated || !currentUserId || Platform.OS === 'web') return;

    const handleCallNotificationResponse = async (
      response: Notifications.NotificationResponse | null
    ) => {
      if (!response) return;
      const parsed = extractCallNotificationFromResponse(response);
      if (!parsed || parsed.type !== 'incoming_call') return;

      const notifId = response.notification.request.identifier;
      const dedupeKey = `${notifId}:${parsed.actionIdentifier}`;
      if (handledCallNotifIdsRef.current.has(dedupeKey)) return;
      handledCallNotifIdsRef.current.add(dedupeKey);

      void Notifications.dismissNotificationAsync(notifId).catch(() => {});
      void dismissIncomingCallNotification(parsed.callId);

      if (parsed.actionIdentifier === 'decline') {
        if (getSocket()?.connected) {
          await emitCallReject(parsed.callId);
        } else {
          await rejectCallViaApi(parsed.callId).catch(() =>
            connectMobileSocket().then(() => emitCallReject(parsed.callId))
          );
        }
        if (activeCallRef.current?.id === parsed.callId) {
          await finishCall('Call declined');
        }
        return;
      }

      if (callStateRef.current === 'idle') {
        const active = await getActiveCall().catch(() => null);
        if (active && active.id === parsed.callId && active.status === 'ringing') {
          clearTimers();
          activeCallRef.current = active;
          callStateRef.current = 'ringing';
          setActiveCall(active);
          setPeer(
            active.caller ?? {
              id: parsed.callerId ?? active.callerId,
              name: parsed.callerName ?? 'beeSky User',
              username: parsed.callerUsername,
              avatarUrl: parsed.callerAvatarUrl,
            }
          );
          setCallType(active.callType);
          setCallState('ringing');
          setIsMuted(false);
          setIsVideoEnabled(active.callType === 'video');
          setIsSpeakerOn(active.callType === 'video');
          setError(null);
          setEndReason(null);
        } else {
          // Call may have already ended or timed out while app was closed
          return;
        }
      }

      if (parsed.actionIdentifier === 'accept') {
        await acceptCall();
      } else {
        await connectMobileSocket();
        void emitCallRinging(parsed.callId);
      }
    };

    void Notifications.getLastNotificationResponseAsync()
      .then((last) => handleCallNotificationResponse(last))
      .catch(() => {});

    const sub = Notifications.addNotificationResponseReceivedListener((res) => {
      void handleCallNotificationResponse(res);
    });

    return () => {
      sub.remove();
    };
  }, [acceptCall, clearTimers, currentUserId, finishCall, isAuthenticated]);

  const rejectCall = useCallback(async () => {
    void stopIncomingCallRingtone();
    const call = activeCallRef.current;
    if (!call) {
      resetToIdle();
      return;
    }
    void dismissIncomingCallNotification(call.id);
    if (getSocket()?.connected) {
      void emitCallReject(call.id);
    } else {
      void rejectCallViaApi(call.id).catch(() =>
        connectMobileSocket().then(() => emitCallReject(call.id))
      );
    }
    await finishCall('Call declined');
  }, [finishCall, resetToIdle]);

  const endCall = useCallback(async () => {
    const call = activeCallRef.current;
    const state = callStateRef.current;
    if (!call) {
      await cleanupMedia();
      resetToIdle();
      return;
    }

    if (state === 'calling') {
      void emitCallCancel(call.id);
      await finishCall('Call cancelled');
      return;
    }

    void emitCallEnd(call.id, 'completed');
    await finishCall('Call ended');
  }, [cleanupMedia, finishCall, resetToIdle]);

  const toggleMute = useCallback(async () => {
    const room = roomRef.current;
    if (!room) return;
    const nextMuted = !isMuted;
    await room.localParticipant.setMicrophoneEnabled(!nextMuted);
    setIsMuted(nextMuted);
    if (groupCallSummaryRef.current?.callId) {
      emitGroupCallMute(groupCallSummaryRef.current.callId, nextMuted);
    }
  }, [isMuted]);

  const toggleVideo = useCallback(async () => {
    const room = roomRef.current;
    if (!room) return;
    const nextEnabled = !isVideoEnabled;
    if (nextEnabled) {
      const granted = await requestCallPermissions('video');
      if (!granted) return;
    }
    await room.localParticipant.setCameraEnabled(nextEnabled);
    setIsVideoEnabled(nextEnabled);
    syncTracksFromRoom(room);
    if (groupCallSummaryRef.current?.callId) {
      emitGroupCallCamera(groupCallSummaryRef.current.callId, !nextEnabled);
    }
  }, [isVideoEnabled, syncTracksFromRoom]);

  const switchCamera = useCallback(async () => {
    const room = roomRef.current;
    if (!room) return;
    const pub = room.localParticipant.getTrackPublication(Track.Source.Camera);
    const track = pub?.videoTrack as LocalVideoTrack | undefined;
    if (!track) return;
    const nextFront = !frontCameraRef.current;
    frontCameraRef.current = nextFront;
    setIsFrontCamera(nextFront);
    await track.restartTrack({
      facingMode: nextFront ? 'user' : 'environment',
    });
  }, []);

  const toggleSpeaker = useCallback(async () => {
    const nextSpeaker = !isSpeakerOn;
    setIsSpeakerOn(nextSpeaker);
    await selectOutputRoute(nextSpeaker);
  }, [isSpeakerOn]);

  const dismissEnded = useCallback(() => {
    void cleanupMedia();
    resetToIdle();
  }, [cleanupMedia, resetToIdle]);

  const connectGroupLiveKit = useCallback(
    async (
      livekitUrl: string,
      token: string,
      type: CallType,
      summary: ActiveGroupCallSummary
    ) => {
      const epoch = sessionEpochRef.current;
      const isStale = () => !isMountedRef.current || sessionEpochRef.current !== epoch;
      try {
        ensureLiveKitGlobals();
        await cleanupMedia();
        if (isStale()) return;

        const defaultSpeaker = type === 'video';
        setIsSpeakerOn(defaultSpeaker);
        setCallType(type);

        if (Platform.OS !== 'web') {
          // Ensure any ringtone/ringback expo-audio mode reset completes before
          // LiveKit configures MODE_IN_COMMUNICATION + earpiece routing.
          await stopAllCallTones();
          if (isStale()) return;
          await AudioSession.configureAudio({
            android: {
              audioTypeOptions: AndroidAudioTypePresets.communication,
              preferredOutputList: defaultSpeaker
                ? ['bluetooth', 'headset', 'speaker', 'earpiece']
                : ['bluetooth', 'headset', 'earpiece', 'speaker'],
            },
            ios: {
              defaultOutput: defaultSpeaker ? 'speaker' : 'earpiece',
            },
          });
          if (isStale()) return;
          await AudioSession.startAudioSession();
          audioStartedRef.current = true;
          if (isStale()) {
            await teardownMediaAndTimers();
            return;
          }
          if (!defaultSpeaker) {
            await selectOutputRoute(false);
            if (isStale()) {
              await teardownMediaAndTimers();
              return;
            }
          }
        }

        const room = new Room({
          adaptiveStream: true,
          dynacast: true,
          videoCaptureDefaults: {
            resolution: VideoPresets.h720.resolution,
          },
        });
        roomRef.current = room;

        const handleTrackChange = () => {
          if (!isStale() && roomRef.current === room) {
            syncTracksFromRoom(room);
          }
        };

        room.on(RoomEvent.TrackSubscribed, handleTrackChange);
        room.on(RoomEvent.TrackUnsubscribed, handleTrackChange);
        room.on(RoomEvent.TrackMuted, handleTrackChange);
        room.on(RoomEvent.TrackUnmuted, handleTrackChange);
        room.on(RoomEvent.LocalTrackPublished, handleTrackChange);
        room.on(RoomEvent.LocalTrackUnpublished, handleTrackChange);
        room.on(RoomEvent.ParticipantConnected, handleTrackChange);
        room.on(RoomEvent.ParticipantDisconnected, handleTrackChange);
        room.on(RoomEvent.Disconnected, () => {
          if (
            !isStale() &&
            roomRef.current === room &&
            (groupCallUiStateRef.current === 'connecting' ||
              groupCallUiStateRef.current === 'connected')
          ) {
            void cleanupMedia().then(() => {
              if (!isMountedRef.current) return;
              setGroupCallUiState('idle');
              setGroupCallSummary(null);
              setGroupIncomingCaller(null);
              setDurationSeconds(0);
            });
          }
        });

        await room.connect(livekitUrl, token);
        if (isStale()) {
          await teardownMediaAndTimers();
          return;
        }
        await room.localParticipant.setMicrophoneEnabled(true);
        if (isStale()) {
          await teardownMediaAndTimers();
          return;
        }
        setIsMuted(false);

        if (type === 'video') {
          await room.localParticipant.setCameraEnabled(true);
          if (isStale()) {
            await teardownMediaAndTimers();
            return;
          }
          setIsVideoEnabled(true);
        } else {
          setIsVideoEnabled(false);
        }

        syncTracksFromRoom(room);
        setGroupCallSummary(summary);
        setGroupCallUiState('connected');
        setDurationSeconds(0);
        void dismissIncomingCallNotification();
        void startActiveCallForegroundNotification({
          callId: summary.callId,
          peerName: 'Group Call',
          callType: type,
        });

        if (durationTimerRef.current) {
          clearInterval(durationTimerRef.current);
        }
        durationTimerRef.current = setInterval(() => {
          setDurationSeconds((prev) => prev + 1);
        }, 1000);
      } catch (err) {
        if (isStale()) {
          await teardownMediaAndTimers();
          return;
        }
        setError(
          err instanceof Error ? err.message : 'Failed to connect group call.'
        );
        await cleanupMedia();
        setGroupCallUiState('idle');
        setGroupCallSummary(null);
      }
    },
    [cleanupMedia, syncTracksFromRoom, teardownMediaAndTimers]
  );

  const startGroupCall = useCallback(
    async (conversationId: string, nextType: CallType) => {
      if (callStateRef.current !== 'idle' || groupCallUiStateRef.current !== 'idle') {
        return;
      }
      const epoch = sessionEpochRef.current;
      const isStale = () => !isMountedRef.current || sessionEpochRef.current !== epoch;
      const granted = await requestCallPermissions(nextType);
      if (isStale()) return;
      if (!granted) {
        setError(
          nextType === 'video'
            ? 'Microphone and camera permissions are required for group video calls.'
            : 'Microphone permission is required for group audio calls.'
        );
        return;
      }

      setError(null);
      setCallType(nextType);
      groupCallInitiatedByMeRef.current = true;
      setGroupCallUiState('connecting');
      await connectMobileSocket();
      if (isStale()) return;
      const ack = await emitGroupCallStart(conversationId, nextType);
      if (isStale()) {
        if (ack.ok && ack.data?.summary?.callId) {
          void emitGroupCallLeave(ack.data.summary.callId);
        }
        return;
      }
      if (!ack.ok || !ack.data) {
        setError(ack.error || 'Could not start group call.');
        setGroupCallUiState('idle');
        return;
      }

      setActiveGroupCallsByConversation((prev) => ({
        ...prev,
        [conversationId]: ack.data!.summary,
      }));
      await connectGroupLiveKit(
        ack.data.livekitUrl,
        ack.data.token,
        nextType,
        ack.data.summary
      );
    },
    [connectGroupLiveKit]
  );

  const joinGroupCall = useCallback(
    async (payload: { callId?: string; conversationId?: string }) => {
      if (callStateRef.current !== 'idle') return;
      const epoch = sessionEpochRef.current;
      const isStale = () => !isMountedRef.current || sessionEpochRef.current !== epoch;
      const targetType = groupCallSummaryRef.current?.callType ?? 'audio';
      const granted = await requestCallPermissions(targetType);
      if (isStale()) return;
      if (!granted) {
        setError('Microphone permission is required to join call.');
        return;
      }

      setError(null);
      groupCallInitiatedByMeRef.current = false;
      setGroupCallUiState('connecting');
      await connectMobileSocket();
      if (isStale()) return;
      const ack = await emitGroupCallJoin(payload);
      if (isStale()) {
        if (ack.ok && ack.data?.summary?.callId) {
          void emitGroupCallLeave(ack.data.summary.callId);
        }
        return;
      }
      if (!ack.ok || !ack.data) {
        setError(ack.error || 'Could not join group call.');
        setGroupCallUiState('idle');
        return;
      }

      await connectGroupLiveKit(
        ack.data.livekitUrl,
        ack.data.token,
        ack.data.summary.callType,
        ack.data.summary
      );
    },
    [connectGroupLiveKit]
  );

  const declineIncomingGroupCall = useCallback(() => {
    groupCallInitiatedByMeRef.current = false;
    setGroupCallUiState('idle');
    setGroupCallSummary(null);
    setGroupIncomingCaller(null);
  }, []);

  const leaveGroupCall = useCallback(async () => {
    groupCallInitiatedByMeRef.current = false;
    const summary = groupCallSummaryRef.current;
    if (summary?.callId) {
      void emitGroupCallLeave(summary.callId);
    }
    await cleanupMedia();
    setGroupCallUiState('idle');
    setGroupCallSummary(null);
    setGroupIncomingCaller(null);
    setDurationSeconds(0);
  }, [cleanupMedia]);

  const endGroupCall = useCallback(async () => {
    groupCallInitiatedByMeRef.current = false;
    const summary = groupCallSummaryRef.current;
    if (summary?.callId) {
      void emitGroupCallEnd(summary.callId);
    }
    await cleanupMedia();
    setGroupCallUiState('idle');
    setGroupCallSummary(null);
    setGroupIncomingCaller(null);
    setDurationSeconds(0);
  }, [cleanupMedia]);

  const acceptFromNative = useCallback(
    async (callId: string, payload?: NativeCallIncomingPayload) => {
      const epoch = sessionEpochRef.current;
      const isStale = () => !isMountedRef.current || sessionEpochRef.current !== epoch;
      void stopIncomingCallRingtone();
      void dismissIncomingCallNotification(callId);

      if (
        activeCallRef.current?.id === callId &&
        callStateRef.current === 'ringing'
      ) {
        await acceptCall();
        return;
      }
      if (acceptingCallIdRef.current === callId) return;
      if (payload?.isGroup) {
        await joinGroupCall({ callId });
        return;
      }
      if (
        callStateRef.current !== 'idle' &&
        activeCallRef.current?.id !== callId
      ) {
        return;
      }

      const callType: CallType =
        payload?.callType === 'video' ? 'video' : 'audio';
      const optimisticCall: CallRecord = {
        id: callId,
        conversationId: payload?.conversationId ?? '',
        callerId: payload?.callerId ?? '',
        receiverId: currentUserId ?? '',
        callType,
        status: 'ringing',
        roomName: null,
        startedAt: null,
        answeredAt: null,
        endedAt: null,
        durationSeconds: 0,
        endReason: null,
        createdAt: new Date().toISOString(),
        caller: payload
          ? {
              id: payload.callerId,
              name: payload.callerName,
              username: payload.callerUsername,
              avatarUrl: payload.callerAvatarUrl,
            }
          : undefined,
      };

      clearTimers();
      acceptingCallIdRef.current = callId;
      activeCallRef.current = optimisticCall;
      callStateRef.current = 'connecting';
      setActiveCall(optimisticCall);
      setPeer(
        optimisticCall.caller ?? {
          id: optimisticCall.callerId,
          name: 'beeSky User',
          username: null,
          avatarUrl: null,
        }
      );
      setCallType(callType);
      setCallState('connecting');
      setIsMuted(false);
      setIsVideoEnabled(callType === 'video');
      setIsSpeakerOn(callType === 'video');
      setError(null);
      setEndReason(null);

      const granted = await requestCallPermissions(callType);
      if (isStale()) return;
      if (!granted) {
        void rejectCallViaApi(callId).catch(() => {});
        await finishCall(
          'Permission required',
          callType === 'video'
            ? 'Microphone and camera permissions are required for video calls.'
            : 'Microphone permission is required for audio calls.'
        );
        return;
      }

      await connectMobileSocket();
      if (isStale()) return;
      const ack = await emitCallAccept(callId);
      if (isStale()) {
        if (ack.ok && ack.data) {
          void emitCallEnd(ack.data.call.id, 'completed');
        }
        return;
      }
      if (!ack.ok || !ack.data) {
        const isEndedError =
          /not found|ended|no longer ringing|cancelled/i.test(ack.error ?? '');
        await finishCall(
          isEndedError ? 'Call ended' : 'Call failed',
          isEndedError ? null : ack.error || 'Could not accept call.'
        );
        return;
      }

      setActiveCall(ack.data.call);
      await connectToLiveKit(
        ack.data.livekitUrl,
        ack.data.token,
        ack.data.call.callType,
        ack.data.call.id
      );
    },
    [
      acceptCall,
      clearTimers,
      connectToLiveKit,
      currentUserId,
      finishCall,
      joinGroupCall,
    ]
  );

  useEffect(() => {
    if (!isAuthenticated) return;
    registerAndroidForegroundCallService();
    return subscribeNativeCallEvents({
      onIncoming: (payload) => {
        if (payload.isGroup || callStateRef.current !== 'idle') return;
        if (activeCallRef.current?.id === payload.callId) return;
        const incomingCall: CallRecord = {
          id: payload.callId,
          conversationId: payload.conversationId,
          callerId: payload.callerId,
          receiverId: currentUserId ?? '',
          callType: payload.callType,
          status: 'ringing',
          roomName: null,
          startedAt: null,
          answeredAt: null,
          endedAt: null,
          durationSeconds: 0,
          endReason: null,
          createdAt: new Date().toISOString(),
          caller: {
            id: payload.callerId,
            name: payload.callerName,
            username: payload.callerUsername,
            avatarUrl: payload.callerAvatarUrl,
          },
        };
        clearTimers();
        setActiveCall(incomingCall);
        setPeer(incomingCall.caller ?? null);
        setCallType(payload.callType);
        setCallState('ringing');
        setIsMuted(false);
        setIsVideoEnabled(payload.callType === 'video');
        setIsSpeakerOn(payload.callType === 'video');
        setError(null);
        setEndReason(null);
        void connectMobileSocket().then(() => emitCallRinging(payload.callId));
      },
      onAccept: (callId, payload) => {
        void acceptFromNative(callId, payload);
      },
      onDecline: (callId) => {
        if (activeCallRef.current?.id === callId) {
          void rejectCall();
        } else if (groupCallSummaryRef.current?.callId === callId) {
          declineIncomingGroupCall();
        } else {
          void rejectCallViaApi(callId).catch(() =>
            connectMobileSocket().then(() => emitCallReject(callId))
          );
        }
      },
      onEnded: (callId, reason) => {
        if (
          activeCallRef.current?.id === callId &&
          (callStateRef.current === 'ringing' ||
            callStateRef.current === 'connecting')
        ) {
          void finishCall(reason === 'missed' ? 'No answer' : 'Call cancelled');
        }
      },
      onEndCall: () => {
        if (groupCallUiStateRef.current !== 'idle') {
          void leaveGroupCall();
        } else if (callStateRef.current !== 'idle') {
          void endCall();
        }
      },
    });
  }, [
    acceptFromNative,
    clearTimers,
    currentUserId,
    declineIncomingGroupCall,
    endCall,
    finishCall,
    isAuthenticated,
    leaveGroupCall,
    rejectCall,
  ]);

  const value = useMemo<CallContextValue>(
    () => ({
      callState,
      callType,
      activeCall,
      peer,
      localVideoTrack,
      remoteVideoTrack,
      isMuted,
      isVideoEnabled,
      isSpeakerOn,
      isFrontCamera,
      durationSeconds,
      endReason,
      error,
      startCall,
      acceptCall,
      rejectCall,
      endCall,
      toggleMute,
      toggleVideo,
      switchCamera,
      toggleSpeaker,
      dismissEnded,
      groupCallUiState,
      groupCallSummary,
      groupIncomingCaller,
      groupRemoteVideoTracks,
      activeGroupCallsByConversation,
      startGroupCall,
      joinGroupCall,
      declineIncomingGroupCall,
      leaveGroupCall,
      endGroupCall,
    }),
    [
      acceptCall,
      activeCall,
      activeGroupCallsByConversation,
      callState,
      callType,
      declineIncomingGroupCall,
      dismissEnded,
      durationSeconds,
      endCall,
      endGroupCall,
      endReason,
      error,
      groupCallSummary,
      groupCallUiState,
      groupIncomingCaller,
      groupRemoteVideoTracks,
      isFrontCamera,
      isMuted,
      isSpeakerOn,
      isVideoEnabled,
      joinGroupCall,
      leaveGroupCall,
      localVideoTrack,
      peer,
      rejectCall,
      remoteVideoTrack,
      startCall,
      startGroupCall,
      switchCamera,
      toggleMute,
      toggleSpeaker,
      toggleVideo,
    ]
  );

  return <CallContext.Provider value={value}>{children}</CallContext.Provider>;
}

export function useCall() {
  const context = useContext(CallContext);
  if (!context) {
    throw new Error('useCall must be used inside CallProvider');
  }
  return context;
}
