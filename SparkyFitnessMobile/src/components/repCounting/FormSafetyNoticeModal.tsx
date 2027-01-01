import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { getFormSafetyNoticeCopy } from '../../utils/formFeedbackCopy';

interface Props {
  visible: boolean;
  onAcknowledge: () => void;
  onDecline: () => void;
}

/**
 * First-use safety notice shown before live form feedback starts.
 * Uses fixed high-contrast modal styling over the camera screen.
 */
export default function FormSafetyNoticeModal({
  visible,
  onAcknowledge,
  onDecline,
}: Props) {
  const { t } = useTranslation();
  const copy = getFormSafetyNoticeCopy(t);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onDecline}
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <Text style={styles.title}>{copy.title}</Text>
          <Text style={styles.body}>{copy.body}</Text>
          <Pressable
            style={styles.button}
            onPress={onAcknowledge}
            accessibilityRole="button"
            accessibilityLabel={copy.confirm}
          >
            <Text style={styles.buttonText}>{copy.confirm}</Text>
          </Pressable>
          <Pressable
            style={styles.declineButton}
            onPress={onDecline}
            accessibilityRole="button"
            accessibilityLabel={copy.decline}
          >
            <Text style={styles.declineButtonText}>{copy.decline}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 16,
    backgroundColor: '#1e293b',
    padding: 20,
    gap: 12,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: '#f8fafc',
  },
  body: {
    fontSize: 14,
    lineHeight: 20,
    color: '#cbd5e1',
  },
  button: {
    marginTop: 6,
    borderRadius: 10,
    backgroundColor: '#3b82f6',
    paddingVertical: 12,
    alignItems: 'center',
  },
  buttonText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#ffffff',
  },
  declineButton: {
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  declineButtonText: {
    fontSize: 14,
    fontWeight: '500',
    color: '#94a3b8',
  },
});
