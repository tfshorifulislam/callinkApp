import { Modal, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Brand } from "@/constants/brand";
import { useCall } from "@/providers/call-provider";
import { AudioCallOverlay } from "./AudioCallOverlay";
import { VideoCallOverlay } from "./VideoCallOverlay";

export function CallOverlay() {
  const { callState, callType, rejectCall, endCall, dismissEnded } = useCall();

  if (callState === "idle") {
    return null;
  }

  return (
    <Modal
      visible
      animationType="fade"
      statusBarTranslucent
      presentationStyle="fullScreen"
      onRequestClose={() => {
        if (callState === "ringing") {
          void rejectCall();
        } else if (callState === "ended") {
          dismissEnded();
        } else {
          void endCall();
        }
      }}
    >
      <View style={styles.root}>
        <SafeAreaView style={styles.safeArea}>
          {callType === "video" ? <VideoCallOverlay /> : <AudioCallOverlay />}
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: Brand.colors.splashBackground,
  },
  safeArea: {
    flex: 1,
  },
});
