import { useState } from 'react';
import { Modal, Pressable, SafeAreaView, StyleSheet, Text, View } from 'react-native';
import NetworkLogger, { startNetworkLogging } from 'react-native-network-logger';

if (__DEV__) startNetworkLogging();

export function NetworkLoggerDebugModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  return <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
    <SafeAreaView style={styles.modal}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={styles.heading}>Network logs</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Close network logs" onPress={onClose}
          style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}>
          <Text style={styles.closeText}>Close</Text>
        </Pressable>
      </View>
      <View style={styles.logger}><NetworkLogger /></View>
    </SafeAreaView>
  </Modal>;
}

export function NetworkLoggerDebugTools() {
  const [visible, setVisible] = useState(false);
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel="Open network logs" onPress={() => setVisible(true)}
      style={({ pressed }) => [styles.floatingButton, pressed && styles.pressed]}>
      <Text style={styles.floatingText}>NET</Text>
    </Pressable>
    <NetworkLoggerDebugModal visible={visible} onClose={() => setVisible(false)} />
  </>;
}

const styles = StyleSheet.create({
  modal: { flex: 1, backgroundColor: '#FFFFFF' },
  header: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    backgroundColor: '#17212B',
  },
  heading: { color: '#FFFFFF', fontSize: 17, fontWeight: '700' },
  closeButton: { minWidth: 56, alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8 },
  closeText: { color: '#FFFFFF', fontSize: 15, fontWeight: '600' },
  logger: { flex: 1 },
  floatingButton: {
    position: 'absolute',
    right: 16,
    bottom: 96,
    minWidth: 44,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 20,
    paddingHorizontal: 12,
    backgroundColor: '#155E75',
    elevation: 8,
    zIndex: 1000,
  },
  floatingText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
  pressed: { opacity: 0.72 },
});
