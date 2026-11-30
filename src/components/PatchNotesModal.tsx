import React from 'react';
import {
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { PATCH_NOTES } from '../data/patchNotes';

interface PatchNotesModalProps {
  visible: boolean;
  onClose: () => void;
}

export function PatchNotesModal({ visible, onClose }: PatchNotesModalProps) {
  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
    >
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.headerTitle}>📋 PATCH NOTES</Text>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeText}>✕</Text>
            </TouchableOpacity>
          </View>

          <ScrollView contentContainerStyle={styles.listContent}>
            {PATCH_NOTES.map((patch, index) => (
              <View
                key={patch.version}
                style={[styles.patchCard, index === 0 && styles.latestCard]}
              >
                <View style={styles.patchTopRow}>
                  <View style={styles.versionBadge}>
                    <Text style={styles.versionText}>{patch.version}</Text>
                  </View>
                  <Text style={styles.dateText}>{patch.date}</Text>
                </View>

                <Text style={styles.patchTitle}>{patch.title}</Text>

                <View style={styles.bulletsBox}>
                  {patch.highlights.map((item, idx) => (
                    <Text key={idx} style={styles.bulletLine}>
                      • {item}
                    </Text>
                  ))}
                </View>
              </View>
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.85)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 14,
  },
  sheet: {
    width: '100%',
    maxWidth: 480,
    maxHeight: '82%',
    backgroundColor: '#0f172a',
    borderRadius: 18,
    borderWidth: 1,
    borderColor: '#334155',
    padding: 16,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  headerTitle: {
    color: '#f8fafc',
    fontSize: 16,
    fontWeight: '900',
    letterSpacing: 1,
  },
  closeBtn: {
    backgroundColor: '#1e293b',
    width: 32,
    height: 32,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
  },
  closeText: {
    color: '#cbd5e1',
    fontWeight: '900',
    fontSize: 14,
  },
  listContent: {
    gap: 10,
    paddingBottom: 12,
  },
  patchCard: {
    backgroundColor: '#1e293b',
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#334155',
    gap: 6,
  },
  latestCard: {
    borderColor: '#3b82f6',
  },
  patchTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  versionBadge: {
    backgroundColor: '#1d4ed8',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  versionText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '900',
  },
  dateText: {
    color: '#94a3b8',
    fontSize: 11,
    fontWeight: '600',
  },
  patchTitle: {
    color: '#f8fafc',
    fontSize: 15,
    fontWeight: '800',
  },
  bulletsBox: {
    gap: 4,
    marginTop: 2,
  },
  bulletLine: {
    color: '#cbd5e1',
    fontSize: 12,
    lineHeight: 17,
  },
});